import {
  FakeCard,
  fillerCards,
  FOREST_PRINTING_COUNT,
  INSECT_VARIANT_COUNT,
} from "../../test/scryfall/cards";
import {
  FakeScryfall,
  installFakeScryfall,
} from "../../test/scryfall/fakeScryfall";
import { runWithTimers } from "../../test/scryfall/timers";
import { ScryfallCard } from "../../types";
import { parseDeck } from "../parseDeck";

type FetchCardArt = typeof import("./fetchCardArt");

let api: FetchCardArt;
let scryfall: FakeScryfall;

beforeEach(async () => {
  jest.useFakeTimers();
  // Fresh modules so scryfallFetch's pacing state doesn't leak between tests
  jest.resetModules();
  api = await import("./fetchCardArt");
  scryfall = installFakeScryfall();
});

afterEach(() => {
  scryfall.uninstall();
  jest.useRealTimers();
});

const loadDeck = async (deckText: string) => {
  const onFetched = jest.fn();
  const cards = await runWithTimers(
    api.fetchAllCardMetadata({ cards: parseDeck(deckText).cards, onFetched }),
  );
  return { cards, onFetched };
};

const printingsFor = (printing: ScryfallCard) =>
  runWithTimers(api.fetchPrintingsFor(printing));

const selected = (card: {
  allPrintings: ScryfallCard[];
  selectedIndex: number;
}) => card.allPrintings[card.selectedIndex];

const collectionRequests = () =>
  scryfall.requests.filter((request) => request.path === "/cards/collection");

const identifiersSent = (requestIndex: number) =>
  (collectionRequests()[requestIndex].body as { identifiers: unknown[] })
    .identifiers;

describe("fetchAllCardMetadata", () => {
  it("uses exactly the printing asked for with [SET:NUM]", async () => {
    const { cards } = await loadDeck("1x Skullclamp [C19:222]");

    expect(selected(cards[0])).toMatchObject({
      set: "c19",
      collector_number: "222",
    });
    expect(cards[0].imageUrls).toEqual([
      "https://cards.scryfall.io/normal/front/c19-222.jpg",
    ]);
    expect(cards[0].printingsLoaded).toBe(false);
  });

  it("looks cards up by name when no printing, or a blank [:], is given", async () => {
    const { cards } = await loadDeck("1x Skullclamp\n1x Skullclamp [:]");

    for (const card of cards) {
      expect(selected(card).name).toBe("Skullclamp");
      expect(card.imageUrls).toHaveLength(1);
    }
  });

  it("falls back to the name when the requested printing doesn't exist", async () => {
    const { cards } = await loadDeck("1x Skullclamp [C19:999]");

    expect(selected(cards[0]).name).toBe("Skullclamp");
    expect(identifiersSent(1)).toEqual([{ name: "Skullclamp" }]);
  });

  it("falls back to the name when the set and number belong to a different card", async () => {
    // FOR0:250 is a Forest
    const { cards } = await loadDeck("1x Skullclamp [FOR0:250]");

    expect(selected(cards[0]).name).toBe("Skullclamp");
  });

  it("matches double faced cards by full name or front face", async () => {
    const { cards } = await loadDeck(
      "1x My Precious // Allure of Power [HOB:176]\n1x My Precious",
    );

    for (const card of cards) {
      expect(selected(card).name).toBe("My Precious // Allure of Power");
      expect(card.isDoubleFaced).toBe(true);
      expect(card.imageUrls).toHaveLength(2);
    }
  });

  it("doesn't mix up cards when one name is a prefix of another", async () => {
    // "Fireball" starts with "Fire", the front face of Fire // Ice
    const { cards } = await loadDeck("1x Fireball\n1x Fire");

    expect(selected(cards[0]).name).toBe("Fireball");
    expect(selected(cards[1]).name).toBe("Fire // Ice");
  });

  it("gives an unknown card a placeholder so suggestions can be offered", async () => {
    const { cards } = await loadDeck("1x Skulclamp");

    expect(cards[0].imageUrls).toEqual([]);
    expect(selected(cards[0]).set).toBe("");
    expect(cards[0].printingsLoaded).toBeUndefined();
  });

  it("reports each card exactly once", async () => {
    const { onFetched } = await loadDeck(
      "1x Skullclamp\n1x Fireball [M10:999]\n1x Skulclamp\n1x Fire // Ice [APC:128]",
    );

    const indices = onFetched.mock.calls.map(([index]) => index);
    expect(indices.sort()).toEqual([0, 1, 2, 3]);
  });

  it("loads a large deck in batches of 75 without any searches", async () => {
    scryfall.addCards(...fillerCards(80));
    const deck = fillerCards(80)
      .map((card) => `1x ${card.name}`)
      .join("\n");

    const { cards } = await loadDeck(deck);

    expect(cards.every((card) => card.imageUrls.length === 1)).toBe(true);
    expect(collectionRequests()).toHaveLength(2);
    expect(identifiersSent(0)).toHaveLength(75);
    expect(identifiersSent(1)).toHaveLength(5);
    expect(scryfall.requests).toHaveLength(2);
  });

  it("only asks for a repeated card once", async () => {
    const { cards } = await loadDeck("1x Skullclamp\n2x Skullclamp");

    expect(identifiersSent(0)).toEqual([{ name: "Skullclamp" }]);
    expect(cards.map((card) => card.imageUrls.length)).toEqual([1, 1]);
  });

  it("stays under Scryfall's rate limits loading a big deck and opening cards", async () => {
    // The original bug: a deck of ~50 cards hit the 2/sec search limit
    // halfway through, and every card after that failed
    scryfall.addCards(...fillerCards(150));
    const { cards } = await loadDeck(
      fillerCards(150)
        .map((card) => `1x ${card.name}`)
        .join("\n"),
    );
    for (const card of cards.slice(0, 10)) {
      expect(await printingsFor(selected(card))).not.toHaveLength(0);
    }

    expect(scryfall.rateLimited()).toEqual([]);
    expect(cards.every((card) => card.imageUrls.length === 1)).toBe(true);
  });

  it("waits out a 429 and still loads every card", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    scryfall.failNext(429, { retryAfter: 2 });

    const { cards } = await loadDeck("1x Skullclamp\n1x Fireball");

    expect(cards.map((card) => selected(card).name)).toEqual([
      "Skullclamp",
      "Fireball",
    ]);
    const [limited, retried] = scryfall.requests;
    expect([limited.status, retried.status]).toEqual([429, 200]);
    expect(retried.time - limited.time).toBeGreaterThanOrEqual(2_000);
  });
});

describe("fetchPrintingsFor", () => {
  it("includes every token with the same name, not just one variant", async () => {
    // Each Insect token variant has its own oracle id; searching by oracle id
    // once returned 1 printing instead of ~50
    const { cards } = await loadDeck("1x Insect");

    const printings = (await printingsFor(selected(cards[0]))) as FakeCard[];

    const variants = new Set(printings.map((printing) => printing.oracle_id));
    expect(variants.size).toBe(INSECT_VARIANT_COUNT);
  });

  it("keeps the current printing when it's past the first page of results", async () => {
    // Results are newest first, 175 per page, so the oldest Forest is on page 2
    const { cards } = await loadDeck("1x Forest [FOR0:250]");

    const printings = await printingsFor(selected(cards[0]));

    expect(FOREST_PRINTING_COUNT).toBeGreaterThan(175);
    expect(printings).toHaveLength(176);
    expect(printings[0].id).toBe("for0-250");
  });
});
