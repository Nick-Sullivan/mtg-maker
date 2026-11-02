import { useCallback, useEffect, useRef, useState } from "react";
import { CardArtModal } from "../../components/CardArtModal/CardArtModal";
import { CardSuggestionsModal } from "../../components/CardSuggestionsModal/CardSuggestionsModal";
import {
  fetchAllPrintings,
  getPrintingImageUrls,
  proxyScryfallUrl,
} from "../../functions/scryfall/fetchCardArt";
import { CardWithMetadata, ScryfallCard } from "../../types";
import { CardInputRow } from "../DeckShowcase/CardInputRow";
import "../DeckShowcase/DeckShowcase.css";
import { loadImage } from "../DeckShowcase/imageLoader";
import "./CardFrame.css";
import {
  ArtTransform,
  composeCard,
  coverTransform,
  zoomAbout,
} from "./composeArtwork";
import { Region } from "./pixels";
import { loadFrameFonts, PlateStyle, renderCardFrame } from "./renderCardFrame";
import { symbolCodes } from "./textBox";

interface SourceCard extends CardWithMetadata {
  loading: boolean;
  error: boolean;
}

function emptyCard(name: string): SourceCard {
  return {
    quantity: 1,
    name,
    allPrintings: [],
    selectedIndex: 0,
    imageUrls: [],
    isDoubleFaced: false,
    loading: false,
    error: false,
  };
}

function useDebounce<T>(value: T, delay: number): T {
  const [d, setD] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setD(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return d;
}

// The full-resolution PNG scan, which is what the frame geometry was measured
// against and keeps the card's rounded corners transparent.
function getPrintingPngUrl(printing: ScryfallCard): string | null {
  return (
    printing.image_uris?.png ??
    printing.card_faces?.[0]?.image_uris?.png ??
    null
  );
}

// The frame geometry only fits the regular modern frame, so prefer a printing
// that uses it over showcase / extended-art / borderless versions.
function findStandardPrinting(printings: ScryfallCard[]): number {
  const index = printings.findIndex(
    (p) =>
      p.frame === "2015" &&
      p.border_color === "black" &&
      !p.full_art &&
      !p.frame_effects?.some((e) =>
        ["extendedart", "showcase", "inverted", "etched"].includes(e),
      ),
  );
  return Math.max(index, 0);
}

// The printed text of the card's front face.
function printedText(printing: ScryfallCard) {
  const face = printing.card_faces?.[0];
  return {
    name: face?.name ?? printing.name.split(" // ")[0],
    type: face?.type_line ?? printing.type_line ?? "",
    rules: face?.oracle_text ?? printing.oracle_text ?? "",
    flavor: face?.flavor_text ?? printing.flavor_text ?? "",
    hasPowerToughness: (face?.power ?? printing.power) !== undefined,
  };
}

export function CardFrame() {
  const previewRef = useRef<HTMLCanvasElement>(null);
  const outputRef = useRef<HTMLCanvasElement | null>(null);
  const artInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const [cardName, setCardName] = useState("Kang Prime");
  const debouncedCardName = useDebounce(cardName, 600);
  const [card, setCard] = useState<SourceCard | null>(null);
  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [imgError, setImgError] = useState(false);

  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState("");
  const [altName, setAltName] = useState("");
  const [plateStyle, setPlateStyle] = useState<PlateStyle>("dark");
  const [removeArt, setRemoveArt] = useState(true);
  const [rulesText, setRulesText] = useState("");
  const [flavorText, setFlavorText] = useState("");
  const [symbols, setSymbols] = useState<Map<string, HTMLImageElement>>(
    new Map(),
  );
  const [textMatched, setTextMatched] = useState(true);
  // The rendered frame, before any uploaded artwork goes underneath it.
  const [frame, setFrame] = useState<HTMLCanvasElement | null>(null);
  // The art window the frame render found on this scan.
  const [artBox, setArtBox] = useState<Region | null>(null);
  const [artwork, setArtwork] = useState<HTMLImageElement | null>(null);
  // Where the artwork sits, for the art window with the given key.
  const [placement, setPlacement] = useState<{
    t: ArtTransform;
    box: string;
  } | null>(null);
  const [fontsReady, setFontsReady] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);

  const printing = card?.allPrintings[card.selectedIndex];
  const printed = printing ? printedText(printing) : null;
  const originalName = printed?.name ?? "";

  // The text fields start as the card's own text; the text box is only redrawn
  // once it's been changed, so an untouched card keeps its printed text.
  useEffect(() => {
    setRulesText(printed?.rules ?? "");
    setFlavorText(printed?.flavor ?? "");
  }, [printed?.rules, printed?.flavor]);
  const textEdited =
    !!printed && (rulesText !== printed.rules || flavorText !== printed.flavor);

  useEffect(() => {
    loadFrameFonts().then(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    const name = debouncedCardName.trim();
    if (!name) {
      setCard(null);
      return;
    }
    let cancelled = false;
    setCard({ ...emptyCard(name), loading: true });
    fetchAllPrintings(name).then((printings) => {
      if (cancelled) return;
      if (printings.length === 0) {
        setCard({ ...emptyCard(name), error: true });
        return;
      }
      const selectedIndex = findStandardPrinting(printings);
      const { imageUrls, isDoubleFaced } = getPrintingImageUrls(
        printings[selectedIndex],
      );
      setCard({
        ...emptyCard(name),
        allPrintings: printings,
        selectedIndex,
        imageUrls,
        isDoubleFaced,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [debouncedCardName]);

  const sourceUrl = card?.customImageUrl
    ? card.customImageUrl
    : printing
      ? getPrintingPngUrl(printing)
      : null;

  useEffect(() => {
    setSourceImg(null);
    setImgError(false);
    if (!sourceUrl) return;
    let cancelled = false;
    loadImage(proxyScryfallUrl(sourceUrl))
      .then((img) => !cancelled && setSourceImg(img))
      .catch(() => !cancelled && setImgError(true));
    return () => {
      cancelled = true;
    };
  }, [sourceUrl]);

  // Mana symbols used in the new text, fetched from Scryfall as needed.
  useEffect(() => {
    if (!textEdited) return;
    const missing = symbolCodes(`${rulesText} ${flavorText}`).filter(
      (code) => !symbols.has(code),
    );
    if (!missing.length) return;
    let cancelled = false;
    Promise.all(
      missing.map((code) =>
        loadImage(
          proxyScryfallUrl(`https://svgs.scryfall.io/card-symbols/${code}.svg`),
        )
          .then((img) => [code, img] as const)
          .catch(() => null),
      ),
    ).then((loaded) => {
      if (cancelled) return;
      const found = loaded.filter((l) => l !== null);
      if (found.length)
        setSymbols((current) => new Map([...current, ...found]));
    });
    return () => {
      cancelled = true;
    };
  }, [textEdited, rulesText, flavorText, symbols]);

  useEffect(() => {
    if (!sourceImg || !fontsReady) return;
    const id = setTimeout(() => {
      const result = renderCardFrame(sourceImg, {
        originalName,
        originalType: printed?.type ?? "",
        newName,
        newType,
        altName,
        plateStyle,
        // Uploaded artwork shows through the cleared art box.
        removeArt: removeArt || artwork !== null,
        rulesText: textEdited ? { rules: rulesText, flavor: flavorText } : null,
        hasPowerToughness: printed?.hasPowerToughness ?? false,
        symbols,
      });
      setTextMatched(result.textMatched);
      setFrame(result.canvas);
      setArtBox(result.artBox);
    }, 150);
    return () => clearTimeout(id);
  }, [
    sourceImg,
    fontsReady,
    originalName,
    printed?.type,
    printed?.hasPowerToughness,
    newName,
    newType,
    altName,
    plateStyle,
    removeArt,
    artwork,
    textEdited,
    rulesText,
    flavorText,
    symbols,
  ]);

  // New artwork, or a card with a different art window, starts filling it.
  const boxKey = artBox
    ? `${artBox.x0},${artBox.y0},${artBox.x1},${artBox.y1}`
    : null;
  const cover = artBox && artwork ? coverTransform(artwork, artBox) : null;
  const transform = placement && placement.box === boxKey ? placement.t : cover;
  // Updates from the latest placement, so rapid drags and wheel events
  // don't build on a stale one.
  const setTransform = useCallback(
    (update: (t: ArtTransform) => ArtTransform) => {
      if (!artBox || !boxKey || !artwork) return;
      setPlacement((prev) => {
        const current =
          prev && prev.box === boxKey
            ? prev.t
            : coverTransform(artwork, artBox);
        return { t: update(current), box: boxKey };
      });
    },
    [artBox, boxKey, artwork],
  );

  // Puts the artwork under the frame; cheap enough to rerun on every drag.
  useEffect(() => {
    const preview = previewRef.current;
    if (!frame || !preview) return;
    const output =
      artBox && artwork && transform
        ? composeCard(frame, artBox, artwork, transform)
        : frame;
    outputRef.current = output;
    preview.width = output.width;
    preview.height = output.height;
    const ctx = preview.getContext("2d")!;
    ctx.clearRect(0, 0, preview.width, preview.height);
    ctx.drawImage(output, 0, 0);
  }, [frame, artBox, artwork, transform]);

  const handleArtFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () =>
      loadImage(reader.result as string).then((img) => {
        setArtwork(img);
        setPlacement(null);
      });
    reader.readAsDataURL(file);
  };

  // Converts a pointer position to card px.
  const toCard = (clientX: number, clientY: number) => {
    const canvas = previewRef.current!;
    const rect = canvas.getBoundingClientRect();
    const k = canvas.width / rect.width;
    return { x: (clientX - rect.left) * k, y: (clientY - rect.top) * k };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!artwork) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = toCard(e.clientX, e.clientY);
  };
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const last = dragRef.current;
    if (!last) return;
    const now = toCard(e.clientX, e.clientY);
    dragRef.current = now;
    setTransform((t) => ({
      ...t,
      x: t.x + now.x - last.x,
      y: t.y + now.y - last.y,
    }));
  };
  const handlePointerUp = () => {
    dragRef.current = null;
  };

  // Scrolling over the preview zooms around the cursor. React's wheel handler
  // is passive, so the page would scroll too; this listener can prevent that.
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !artwork) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = toCard(e.clientX, e.clientY);
      setTransform((t) => zoomAbout(t, Math.exp(-e.deltaY * 0.0015), p.x, p.y));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [artwork, setTransform]);

  const zoom = transform && cover ? transform.scale / cover.scale : 1;
  const handleZoom = (value: number) => {
    if (!artBox) return;
    const { x0, y0, x1, y1 } = artBox;
    setTransform((t) =>
      zoomAbout(t, value / zoom, (x0 + x1) / 2, (y0 + y1) / 2),
    );
  };

  const handleSelectPrinting = useCallback(
    (index: number) => {
      if (!card) return;
      const { imageUrls, isDoubleFaced } = getPrintingImageUrls(
        card.allPrintings[index],
      );
      setCard({ ...card, selectedIndex: index, imageUrls, isDoubleFaced });
    },
    [card],
  );

  const handleUploadCustomImage = useCallback(
    (url: string) => {
      if (!card) return;
      if (url === "") {
        const { imageUrls, isDoubleFaced } = getPrintingImageUrls(
          card.allPrintings[card.selectedIndex],
        );
        setCard({
          ...card,
          customImageUrl: undefined,
          imageUrls,
          isDoubleFaced,
        });
      } else {
        setCard({ ...card, customImageUrl: url, imageUrls: [url] });
      }
    },
    [card],
  );

  const handleDownload = () => {
    const canvas = outputRef.current;
    if (!canvas) return;
    const fileName = (newName.trim() || originalName || "card")
      .replace(/[^\w\s,'-]/g, "")
      .replace(/\s+/g, "_");
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileName}.png`;
      a.click();
      URL.revokeObjectURL(url);
    }, "image/png");
  };

  const status = card?.loading
    ? "Looking up card…"
    : card?.error
      ? "Card not found — click the ? for suggestions."
      : imgError
        ? "Couldn't load the card image."
        : sourceUrl && !sourceImg
          ? "Loading card image…"
          : null;

  return (
    <div className="showcase-page">
      <h1 className="showcase-heading">Custom Card</h1>
      <div className="showcase-layout">
        <div className="card-frame-controls">
          <div className="card-frame-field">
            <span className="card-frame-label">Card</span>
            <CardInputRow
              name={cardName}
              card={card}
              onNameChange={setCardName}
              onArtClick={() => setModalOpen(true)}
              onErrorClick={() => setSuggestOpen(true)}
              placeholder="Card name"
            />
            <span className="card-frame-hint">
              Click the thumbnail to pick a different printing.
            </span>
          </div>

          <label className="card-frame-field">
            <span className="card-frame-label">New name</span>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={originalName || "Leave blank to keep the name"}
              className="showcase-input"
            />
          </label>

          <div className="card-frame-field">
            <span className="card-frame-label">Alternate name</span>
            <input
              type="text"
              value={altName}
              onChange={(e) => setAltName(e.target.value)}
              placeholder="Shown on a plate under the title, e.g. Ancient Tomb"
              className="showcase-input"
            />
            <div className="card-frame-toggle">
              {(["dark", "light"] as const).map((style) => (
                <button
                  key={style}
                  className={plateStyle === style ? "active" : ""}
                  onClick={() => setPlateStyle(style)}
                >
                  {style === "dark" ? "Dark (Universes Within)" : "Title bar"}
                </button>
              ))}
            </div>
          </div>

          <label className="card-frame-field">
            <span className="card-frame-label">Type line</span>
            <input
              type="text"
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
              placeholder={printed?.type || "Leave blank to keep the type line"}
              className="showcase-input"
            />
          </label>

          <div className="card-frame-field">
            <span className="card-frame-label">Artwork</span>
            <input
              ref={artInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => {
                handleArtFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="card-frame-toggle">
              <button onClick={() => artInputRef.current?.click()}>
                {artwork ? "Replace artwork" : "Upload artwork"}
              </button>
              {artwork && (
                <button
                  onClick={() => {
                    setArtwork(null);
                    setPlacement(null);
                  }}
                >
                  Remove artwork
                </button>
              )}
            </div>
            {artwork ? (
              <>
                <div className="card-frame-zoom">
                  <span>Zoom</span>
                  <input
                    type="range"
                    min={1}
                    max={4}
                    step={0.01}
                    value={Math.min(4, Math.max(1, zoom))}
                    onChange={(e) => handleZoom(parseFloat(e.target.value))}
                  />
                  <button onClick={() => setPlacement(null)}>Fit</button>
                </div>
                <span className="card-frame-hint">
                  Drag the preview to move the artwork; scroll to zoom.
                </span>
              </>
            ) : (
              <label className="card-frame-check">
                <input
                  type="checkbox"
                  checked={removeArt}
                  onChange={(e) => setRemoveArt(e.target.checked)}
                />
                Make the art box transparent
              </label>
            )}
          </div>

          <span className="card-frame-section">Replace the text box</span>
          <label className="card-frame-field">
            <span className="card-frame-label">Rules text</span>
            <textarea
              value={rulesText}
              onChange={(e) => setRulesText(e.target.value)}
              rows={6}
              className="showcase-textarea"
            />
            <span className="card-frame-hint">
              One ability per line. Symbols like {"{T}"}, {"{2}"}, {"{G}"} or{" "}
              {"{W/U}"}; (reminder text) is set in italics.
            </span>
          </label>
          <label className="card-frame-field">
            <span className="card-frame-label">Flavor text</span>
            <textarea
              value={flavorText}
              onChange={(e) => setFlavorText(e.target.value)}
              rows={3}
              className="showcase-textarea"
            />
          </label>
          {textEdited && (
            <button
              className="card-frame-reset"
              onClick={() => {
                setRulesText(printed.rules);
                setFlavorText(printed.flavor);
              }}
            >
              Reset to the card's text
            </button>
          )}

          {!textMatched && sourceImg && (
            <div className="card-frame-warning">
              This printing's title or type line doesn't line up with the
              standard frame, so the new text may not sit perfectly. Try another
              printing.
            </div>
          )}
        </div>

        <div className="showcase-preview">
          <div className="card-frame-preview">
            <canvas
              ref={previewRef}
              className={`card-frame-canvas${artwork ? " movable" : ""}`}
              style={{ display: sourceImg ? "block" : "none" }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
            {status && <div className="card-frame-status">{status}</div>}
          </div>
          <div className="showcase-preview-actions">
            <button
              className="showcase-download-btn"
              onClick={handleDownload}
              disabled={!sourceImg}
            >
              Download PNG
            </button>
          </div>
        </div>
      </div>

      {modalOpen && card && card.allPrintings.length > 0 && (
        <CardArtModal
          card={card}
          onClose={() => setModalOpen(false)}
          onSelectPrinting={handleSelectPrinting}
          onUploadCustomImage={handleUploadCustomImage}
        />
      )}

      {suggestOpen && card && (
        <CardSuggestionsModal
          card={card}
          onClose={() => setSuggestOpen(false)}
          onSelectSuggestion={(name) => {
            setSuggestOpen(false);
            setCardName(name);
          }}
        />
      )}
    </div>
  );
}
