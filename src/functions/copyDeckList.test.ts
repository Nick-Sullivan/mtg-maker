import { CardWithMetadata, ScryfallCard } from "../types";
import { formatDeckList } from "./copyDeckList";

const printing = (set: string, collector_number: string): ScryfallCard => ({
  id: `${set}-${collector_number}`,
  name: "Skullclamp",
  set,
  set_name: set,
  collector_number,
});

const card = (overrides: Partial<CardWithMetadata>): CardWithMetadata => ({
  quantity: 1,
  name: "Skullclamp",
  allPrintings: [printing("msc", "210")],
  selectedIndex: 0,
  imageUrls: ["https://cards.scryfall.io/normal/front/skullclamp.jpg"],
  isDoubleFaced: false,
  ...overrides,
});

const format = (...cards: CardWithMetadata[]) =>
  formatDeckList({
    cards,
    numCards: cards.length,
    numUniqueCards: cards.length,
  });

describe("formatDeckList", () => {
  it("writes the selected printing as [SET:NUM]", () => {
    expect(
      format(
        card({
          quantity: 2,
          allPrintings: [printing("msc", "210"), printing("dst", "140")],
          selectedIndex: 1,
        }),
      ),
    ).toBe("2x Skullclamp [DST:140]");
  });

  it("leaves out the printing for a card that failed to load, not [:]", () => {
    expect(
      format(card({ allPrintings: [printing("", "")], imageUrls: [] })),
    ).toBe("1x Skullclamp");
  });

  it("marks cards with a custom image as [CUSTOM]", () => {
    expect(format(card({ customImageUrl: "data:image/png;base64,x" }))).toBe(
      "1x Skullclamp [CUSTOM]",
    );
    expect(
      format(
        card({ customImageUrls: ["data:a", "data:b"], isDoubleFaced: true }),
      ),
    ).toBe("1x Skullclamp [CUSTOM]");
  });
});
