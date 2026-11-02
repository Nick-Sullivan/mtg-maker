// All measurements were taken from Scryfall PNG scans (744x1040) of a modern
// (M15+) frame and are stored as fractions of the card's width / height so they
// scale to any source resolution.
const W = 744;
const H = 1040;

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// Roughly the inside edge of the art window, with x1 / y1 exclusive. It moves
// by a few px between printings, so each scan's own is found from this.
export const ART_BOX: Rect = {
  x0: 57 / W,
  y0: 116 / H,
  x1: 689 / W,
  y1: 578 / H,
};

// Interior of the title bar, between its black outlines.
export const TITLE_BAR: Rect = {
  x0: 49 / W,
  y0: 52 / H,
  x1: 692 / W,
  y1: 109 / H,
};

// Rows of the title bar that can contain name ink or mana symbols (excludes the
// highlight along the top and the bevel along the bottom).
export const TITLE_TEXT_BAND = { y0: 57 / H, y1: 103 / H };

// Where the name is set on every card: text origin, baseline, cap height and
// the slight horizontal squeeze Wizards applies. Fitted against the pixels of
// several real cards (gold, mono-colour and borderless frames).
export const NAME = {
  originX: 62.5 / W,
  baseline: 92.25 / H,
  capHeight: 28 / H,
  scaleX: 0.99,
  // Word spaces are ~14px; the gap before the mana cost is far wider.
  maxWordGap: 26 / W,
};

// The type line bar has the same shape as the title bar, further down.
const TYPE_OFFSET = 535 / H;

export const TYPE_BAR: Rect = {
  x0: TITLE_BAR.x0,
  y0: TITLE_BAR.y0 + TYPE_OFFSET,
  x1: TITLE_BAR.x1,
  y1: TITLE_BAR.y1 + TYPE_OFFSET,
};

// The type bar's bottom bevel starts a pixel higher than the title bar's.
export const TYPE_TEXT_BAND = {
  y0: TITLE_TEXT_BAND.y0 + TYPE_OFFSET,
  y1: TITLE_TEXT_BAND.y1 + TYPE_OFFSET - 1 / H,
};

export const TYPE_LINE = {
  originX: 61 / W,
  baseline: 625 / H,
  capHeight: 24 / H,
  scaleX: 0.99,
};

// The set symbol sits against the right end of the type line.
export const SET_SYMBOL = {
  // A cluster ending this close to the bar's end is the set symbol.
  maxEndGap: 20 / W,
  // Pieces of the symbol are at most this far apart.
  maxGap: 6 / W,
};

// Interior of the rules text box.
export const TEXT_BOX: Rect = {
  x0: 55 / W,
  y0: 653 / H,
  x1: 684 / W,
  y1: 955 / H,
};

// A mutate card's band: the background steps by more than this (in luminance)
// from the band to the rest of the box. Plain text boxes stay well under it.
export const MUTATE_BAND_STEP = 40;
// Space kept between the band's edge and the text either side of it.
export const MUTATE_BAND_PADDING = 9 / H;

// The power / toughness box, which overlaps the text box's bottom right,
// from where its shadow starts.
export const PT_BOX: Rect = {
  x0: 578 / W,
  y0: 924 / H,
  x1: 1,
  y1: 1,
};

// Mana symbols in the title bar.
export const MANA_SYMBOL = {
  minWidth: 27 / W,
  maxWidth: 38 / W,
  minHeight: 30 / H,
  maxGap: 12 / W,
};

// The Universes Within alternate-name plate that hangs under the title bar.
// Measured from the "Balin's Tomb" (Ancient Tomb) printing.
export const ALT_PLATE = {
  // The plate's top sits right under the title bar's bottom outline.
  top: 111 / H,
  // Distance from the top of the plate to its outer bottom edge.
  depth: 35 / H,
  // Centre of the concave quarter-circle at each end; mirrored on the right.
  arcCenterX: 64 / W,
  // Bands from the outside in, in px at 1040 high.
  outerOutline: 2 / H,
  rim: 5 / H,
  innerOutline: 3 / H,
  // Baseline of the alternate name, measured up from the plate's outer bottom.
  baselineFromBottom: 15 / H,
  capHeight: 16 / H,
  // Where the frame colour is sampled for the rim: just above the title bar.
  rimSample: { y0: 40 / H, y1: 47 / H },
};
