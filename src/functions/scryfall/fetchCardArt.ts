import {
  Card,
  CardWithMetadata,
  ScryfallCard,
  ScryfallSearchResponse,
} from "../../types";
import {
  COLLECTION_BATCH_SIZE,
  CORS_PROXY_URL,
  SCRYFALL_API_BASE,
} from "./constants";
import { scryfallFetch } from "./scryfallClient";

export function proxyScryfallUrl(url: string): string {
  if (!url.includes("scryfall.io")) return url;
  return `${CORS_PROXY_URL}?url=${encodeURIComponent(url)}`;
}

type CollectionIdentifier =
  | { name: string }
  | { set: string; collector_number: string };

interface CollectionResponse {
  data: ScryfallCard[];
  not_found: CollectionIdentifier[];
}

// Look up many cards at once. /cards/collection takes up to 75 identifiers per
// request, so a whole deck loads in a request or two instead of one per card.
const fetchCardsByCollection = async (
  identifiers: CollectionIdentifier[],
): Promise<ScryfallCard[]> => {
  const found: ScryfallCard[] = [];
  for (let i = 0; i < identifiers.length; i += COLLECTION_BATCH_SIZE) {
    const batch = identifiers.slice(i, i + COLLECTION_BATCH_SIZE);
    try {
      const response = await scryfallFetch(
        `${SCRYFALL_API_BASE}/cards/collection`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifiers: batch }),
        },
      );
      if (!response.ok) {
        console.error(`Card collection lookup failed: ${response.status}`);
        continue;
      }
      const data: CollectionResponse = await response.json();
      found.push(...data.data);
    } catch (error) {
      console.error("Error looking up card collection:", error);
    }
  }
  return found;
};

const hasRequestedPrinting = (card: Card): boolean =>
  !!card.requestedSet?.trim() && !!card.requestedCollectorNumber?.trim();

const nameMatches = (printing: ScryfallCard, requestedName: string): boolean =>
  printing.name.toLowerCase().startsWith(requestedName.toLowerCase());

const findByPrinting = (
  results: ScryfallCard[],
  card: Card,
): ScryfallCard | undefined =>
  results.find(
    (printing) =>
      printing.set.toLowerCase() === card.requestedSet!.trim().toLowerCase() &&
      printing.collector_number.toLowerCase() ===
        card.requestedCollectorNumber!.trim().toLowerCase() &&
      nameMatches(printing, card.name),
  );

const findByName = (
  results: ScryfallCard[],
  card: Card,
): ScryfallCard | undefined => {
  const wanted = card.name.toLowerCase();
  // Prefer an exact match (whole name or front face) over a prefix match, so
  // two cards that share a prefix can't pick up each other's result
  return (
    results.find(
      (printing) =>
        printing.name.toLowerCase() === wanted ||
        printing.card_faces?.[0]?.name?.toLowerCase() === wanted,
    ) ?? results.find((printing) => nameMatches(printing, card.name))
  );
};

const uniqueIdentifiers = (
  identifiers: CollectionIdentifier[],
): CollectionIdentifier[] => {
  const seen = new Set<string>();
  return identifiers.filter((identifier) => {
    const key = JSON.stringify(identifier).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const toCardWithMetadata = (
  card: Card,
  printing: ScryfallCard | undefined,
): CardWithMetadata => {
  if (!printing) {
    // Placeholder so the gallery can offer name suggestions
    return {
      ...card,
      allPrintings: [
        {
          id: "",
          name: card.name,
          set: "",
          set_name: "",
          collector_number: "",
        },
      ],
      selectedIndex: 0,
      imageUrls: [],
      isDoubleFaced: false,
    };
  }
  const { imageUrls, isDoubleFaced } = getPrintingImageUrls(printing);
  return {
    ...card,
    allPrintings: [printing],
    selectedIndex: 0,
    imageUrls,
    isDoubleFaced,
    printingsLoaded: false,
  };
};

interface Params {
  cards: Card[];
  onFetched: (index: number, card: CardWithMetadata) => void;
}
// Find one printing for each card: the requested [SET:NUM] if given and it
// exists, otherwise Scryfall's default printing for the name. The full list
// of printings is loaded later, when a card is opened (fetchPrintingsFor).
export const fetchAllCardMetadata = async ({
  cards,
  onFetched,
}: Params): Promise<CardWithMetadata[]> => {
  const results: (CardWithMetadata | undefined)[] = new Array(cards.length);

  // Pass 1: exact printing where one was asked for, name otherwise
  const firstPass = await fetchCardsByCollection(
    uniqueIdentifiers(
      cards.map((card) =>
        hasRequestedPrinting(card)
          ? {
              set: card.requestedSet!.trim().toLowerCase(),
              collector_number: card.requestedCollectorNumber!.trim(),
            }
          : { name: card.name },
      ),
    ),
  );

  const retryByName: number[] = [];
  cards.forEach((card, index) => {
    const printing = hasRequestedPrinting(card)
      ? findByPrinting(firstPass, card)
      : findByName(firstPass, card);
    if (printing) {
      results[index] = toCardWithMetadata(card, printing);
      onFetched(index, results[index]!);
    } else if (hasRequestedPrinting(card)) {
      retryByName.push(index);
    } else {
      results[index] = toCardWithMetadata(card, undefined);
      onFetched(index, results[index]!);
    }
  });

  // Pass 2: requested printings that don't exist (or are a different card)
  // fall back to looking the card up by name
  if (retryByName.length > 0) {
    const secondPass = await fetchCardsByCollection(
      uniqueIdentifiers(
        retryByName.map((index) => ({ name: cards[index].name })),
      ),
    );
    retryByName.forEach((index) => {
      results[index] = toCardWithMetadata(
        cards[index],
        findByName(secondPass, cards[index]),
      );
      onFetched(index, results[index]!);
    });
  }

  return results as CardWithMetadata[];
};

// Every printing of a card, with `current` guaranteed to be in the list.
// Searches by oracle id rather than name, so the results are exactly this
// card and not others whose names start the same way.
export const fetchPrintingsFor = async (
  current: ScryfallCard,
): Promise<ScryfallCard[]> => {
  const oracleId = current.oracle_id ?? current.card_faces?.[0]?.oracle_id;
  let printings: ScryfallCard[] = [];
  if (oracleId) {
    try {
      const response = await scryfallFetch(
        `${SCRYFALL_API_BASE}/cards/search?q=${encodeURIComponent(
          `oracleid:${oracleId} include:extras`,
        )}&unique=prints&order=released`,
      );
      if (response.ok) {
        const data: ScryfallSearchResponse = await response.json();
        printings = data.data;
      } else {
        console.error(
          `Failed to fetch printings for ${current.name}: ${response.status}`,
        );
      }
    } catch (error) {
      console.error(`Error fetching printings for ${current.name}:`, error);
    }
  } else {
    printings = await fetchAllPrintings(current.name);
  }
  // Scryfall only returns the first page of printings, so a card with many
  // printings (basic lands especially) can be missing the current one
  if (!printings.some((printing) => printing.id === current.id)) {
    printings.unshift(current);
  }
  return printings;
};

export const fetchOnePrinting = async (
  cardName: string,
): Promise<ScryfallCard | null> => {
  try {
    const response = await scryfallFetch(
      `${SCRYFALL_API_BASE}/cards/named?exact=${encodeURIComponent(cardName)}`,
    );
    if (!response.ok) {
      return null;
    }
    return await response.json();
  } catch (error) {
    console.error(`Error fetching card ${cardName}:`, error);
    return null;
  }
};

export const fetchAllPrintings = async (
  cardName: string,
): Promise<ScryfallCard[]> => {
  try {
    const response = await scryfallFetch(
      `${SCRYFALL_API_BASE}/cards/search?q=${encodeURIComponent(
        `!"${cardName}" include:extras`,
      )}&unique=prints&order=released`,
    );
    if (!response.ok) {
      console.error(
        `Failed to fetch printings for ${cardName}: ${response.status}`,
      );
      return [];
    }
    const data: ScryfallSearchResponse = await response.json();
    const filteredData = data.data.filter((card) =>
      card.name.toLowerCase().startsWith(cardName.toLowerCase()),
    );
    return filteredData || [];
  } catch (error) {
    console.error(`Error fetching printings for ${cardName}:`, error);
    return [];
  }
};

export const getPrintingImageUrls = (
  printing: ScryfallCard,
): { imageUrls: string[]; isDoubleFaced: boolean } => {
  if (printing.card_faces && printing.card_faces.length > 0) {
    const faces: string[] = [];
    printing.card_faces.forEach((face) => {
      if (face.image_uris?.normal) {
        faces.push(face.image_uris.normal);
      }
    });
    if (faces.length > 0) {
      return { imageUrls: faces, isDoubleFaced: faces.length > 1 };
    }
  }

  if (printing.image_uris?.normal) {
    return {
      imageUrls: [printing.image_uris.normal],
      isDoubleFaced: false,
    };
  }

  return { imageUrls: [], isDoubleFaced: false };
};

export const fetchCardImageUrl = async (
  cardName: string,
): Promise<string | null> => {
  const card = await fetchOnePrinting(cardName);
  if (!card) {
    return null;
  }

  const { imageUrls } = getPrintingImageUrls(card);
  return imageUrls[0] || null;
};
