import { CardWithMetadata } from "../../types";
import { CardArtItem } from "../CardArtItem/CardArtItem";
import "./CardArtGallery.css";

interface Params {
  cards: CardWithMetadata[];
  onCardClick: (index: number) => void;
  loadingIndices: Set<number>;
}

export function CardArtGallery({ cards, onCardClick, loadingIndices }: Params) {
  return (
    <div className="card-art-container">
      {cards.map((card, index) => (
        <CardArtItem
          key={index}
          card={card}
          onClick={() => onCardClick(index)}
          isLoading={loadingIndices.has(index)}
          isLoaded={!loadingIndices.has(index)}
        />
      ))}
    </div>
  );
}
