export interface Card {
  quantity: number;
  name: string;
  requestedSet?: string;
  requestedCollectorNumber?: string;
  hasCustomImage?: boolean;
}

export interface Deck {
  cards: Card[];
  numCards: number;
  numUniqueCards: number;
}

export interface CardWithMetadata extends Card {
  allPrintings: ScryfallCard[];
  selectedIndex: number;
  customImageUrl?: string;
  customImageUrls?: string[];
  imageUrls: string[];
  isDoubleFaced: boolean;
  // False until every printing has been fetched (done when the card is opened)
  printingsLoaded?: boolean;
  suggestedSimilarNames?: string[];
}
export interface DeckWithMetadata extends Deck {
  cards: CardWithMetadata[];
}

export interface ScryfallCardText {
  type_line?: string;
  oracle_text?: string;
  flavor_text?: string;
  power?: string;
  toughness?: string;
}

export interface ScryfallCard extends ScryfallCardText {
  id: string;
  oracle_id?: string;
  name: string;
  set: string;
  set_name: string;
  collector_number: string;
  color_identity?: string[];
  colors?: string[];
  frame?: string;
  frame_effects?: string[];
  border_color?: string;
  full_art?: boolean;
  image_uris?: {
    small: string;
    normal: string;
    large: string;
    png: string;
    art_crop: string;
    border_crop: string;
  };
  card_faces?: Array<
    ScryfallCardText & {
      name?: string;
      oracle_id?: string;
      image_uris?: {
        small: string;
        normal: string;
        large: string;
        png: string;
        art_crop: string;
        border_crop: string;
      };
    }
  >;
}

export interface ScryfallSearchResponse {
  object: string;
  total_cards: number;
  has_more: boolean;
  data: ScryfallCard[];
}

export type StatusType = "success" | "error" | "info" | "";
