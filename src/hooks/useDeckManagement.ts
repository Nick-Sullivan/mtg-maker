import { useEffect, useRef, useState } from "react";
import { formatDeckList } from "../functions/copyDeckList";
import { parseDeck } from "../functions/parseDeck";
import {
  fetchAllCardMetadata,
  fetchPrintingsFor,
} from "../functions/scryfall/fetchCardArt";
import { CardWithMetadata, DeckWithMetadata, StatusType } from "../types";
export function useDeckManagement() {
  const [deckText, setDeckText] = useState("");
  const [currentDeck, setCurrentDeck] = useState<DeckWithMetadata | null>(null);
  const [status, setStatus] = useState({ message: "", type: "" as StatusType });
  const [isLoading, setIsLoading] = useState(false);
  // Cards still waiting on their Scryfall lookup
  const [loadingIndices, setLoadingIndices] = useState<Set<number>>(
    () => new Set(),
  );
  // Cards whose full printings list is being fetched right now
  const printingsInFlight = useRef<Set<number>>(new Set());
  const [artLoadingComplete, setArtLoadingComplete] = useState(false);

  const deck = parseDeck(deckText);

  useEffect(() => {
    if (currentDeck && artLoadingComplete) {
      const formattedDeckList = formatDeckList(currentDeck);
      setDeckText(formattedDeckList);
    }
  }, [currentDeck, artLoadingComplete]);

  const buildPreservedCardsMap = (): Map<string, CardWithMetadata> => {
    const preservedCards = new Map<string, CardWithMetadata>();
    if (currentDeck) {
      currentDeck.cards.forEach((card) => {
        if (
          card.customImageUrl ||
          (card.customImageUrls && card.customImageUrls.length > 0)
        ) {
          preservedCards.set(card.name.toLowerCase(), card);
        }
      });
    }
    return preservedCards;
  };

  const buildInitialCards = (
    preservedCards: Map<string, CardWithMetadata>,
  ): CardWithMetadata[] => {
    return deck.cards.map((card) => {
      const preserved = preservedCards.get(card.name.toLowerCase());
      if (preserved) {
        return {
          ...preserved,
          quantity: card.quantity,
          requestedSet: card.requestedSet,
          requestedCollectorNumber: card.requestedCollectorNumber,
        };
      }
      return {
        ...card,
        allPrintings: [],
        selectedIndex: 0,
        imageUrls: [],
        isDoubleFaced: false,
      };
    });
  };

  const createFetchCallbacks = () => {
    const onFetched = (index: number, card: CardWithMetadata) => {
      setLoadingIndices((prev) => {
        const next = new Set(prev);
        next.delete(index);
        return next;
      });
      setCurrentDeck((prevDeck) => {
        if (!prevDeck) {
          return prevDeck;
        }
        const updatedCards = [...prevDeck.cards];
        const existing = updatedCards[index];
        if (
          !existing.customImageUrl &&
          !(existing.customImageUrls && existing.customImageUrls.length > 0)
        ) {
          updatedCards[index] = card;
        } else {
          // Keep the custom image, but take the fresh Scryfall data
          updatedCards[index] = {
            ...existing,
            allPrintings: card.allPrintings,
            selectedIndex: card.selectedIndex,
            printingsLoaded: card.printingsLoaded,
            quantity: card.quantity,
          };
        }
        return {
          ...prevDeck,
          cards: updatedCards,
        };
      });
    };

    return { onFetched };
  };

  const fetchCardAtIndex = async (index: number, cardName?: string) => {
    if (!currentDeck || index < 0 || index >= currentDeck.cards.length) return;

    const card = currentDeck.cards[index];
    const cardToFetch = cardName ? { ...card, name: cardName } : card;
    setLoadingIndices((prev) => new Set(prev).add(index));

    try {
      const { onFetched } = createFetchCallbacks();

      await fetchAllCardMetadata({
        cards: [cardToFetch],
        onFetched: (_, fetchedCard) => onFetched(index, fetchedCard),
      });
    } catch (error) {
      console.error("Error fetching card art:", error);
      setStatus({
        message: "Error fetching card art. Please try again.",
        type: "error",
      });
    } finally {
      setLoadingIndices((prev) => {
        const next = new Set(prev);
        next.delete(index);
        return next;
      });
    }
  };

  // Fetch every printing of a card so its art can be changed. Done on demand
  // because it is a /cards/search request, which Scryfall limits to 2/second.
  const loadPrintingsAtIndex = async (index: number) => {
    const card = currentDeck?.cards[index];
    const current = card?.allPrintings[card.selectedIndex];
    if (
      !card ||
      !current?.id ||
      card.printingsLoaded !== false ||
      printingsInFlight.current.has(index)
    ) {
      return;
    }

    printingsInFlight.current.add(index);
    try {
      const printings = await fetchPrintingsFor(current);
      setCurrentDeck((prevDeck) => {
        if (!prevDeck) return prevDeck;
        const latest = prevDeck.cards[index];
        // The deck may have been reloaded, or the art changed, while fetching
        if (latest?.allPrintings[latest.selectedIndex]?.id !== current.id) {
          return prevDeck;
        }
        const updatedCards = [...prevDeck.cards];
        updatedCards[index] = {
          ...latest,
          allPrintings: printings,
          selectedIndex: printings.findIndex(
            (printing) => printing.id === current.id,
          ),
          printingsLoaded: true,
        };
        return { ...prevDeck, cards: updatedCards };
      });
    } finally {
      printingsInFlight.current.delete(index);
    }
  };

  const handleLoadArt = async () => {
    if (deck.numCards === 0) {
      setStatus({ message: "Please paste a card list first!", type: "error" });
      return;
    }

    setIsLoading(true);
    setArtLoadingComplete(false);

    const preservedCards = buildPreservedCardsMap();
    const initialCards = buildInitialCards(preservedCards);

    setLoadingIndices(new Set(initialCards.map((_, index) => index)));
    setCurrentDeck({
      cards: initialCards,
      numCards: deck.numCards,
      numUniqueCards: deck.numUniqueCards,
    });

    try {
      const { onFetched } = createFetchCallbacks();

      await fetchAllCardMetadata({
        cards: deck.cards,
        onFetched,
      });

      setArtLoadingComplete(true);
    } catch (error) {
      console.error("Error fetching card art:", error);
      setStatus({
        message: "Error fetching card art. Please try again.",
        type: "error",
      });
    } finally {
      setLoadingIndices(new Set());
      setIsLoading(false);
    }
  };

  return {
    deckText,
    setDeckText,
    currentDeck,
    setCurrentDeck,
    status,
    setStatus,
    isLoading,
    loadingIndices,
    artLoadingComplete,
    handleLoadArt,
    fetchCardAtIndex,
    loadPrintingsAtIndex,
  };
}
