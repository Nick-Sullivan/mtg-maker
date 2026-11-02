import { setFont } from "./fitLine";
import { RGB } from "./pixels";

const ROMAN = "{size} MPlantin";
const ITALIC = "italic {size} MPlantin";

// Layout of the rules text box, measured from real cards. Positions are px at
// 744x1040 (scaled to the card); the rest are multiples of the cap height.
export interface RulesLayout {
  originX: number;
  rightX: number;
  // The text block, from the first line's cap height to the last baseline, is
  // centred between these.
  top: number;
  bottom: number;
  maxCap: number;
  minCap: number;
  // Baseline to baseline.
  lineHeight: number;
  // Extra space between abilities.
  paragraphGap: number;
  // Extra space between the rules and flavor text, and where the bar goes
  // below the last line of rules.
  flavorGap: number;
  barOffset: number;
  symbolSize: number;
  symbolDrop: number;
  symbolGap: number;
  // Gap kept from the power / toughness box, in px.
  ptPadding: number;
}

export const RULES: RulesLayout = {
  originX: 64,
  rightX: 678,
  top: 663,
  bottom: 940,
  maxCap: 26,
  minCap: 12,
  lineHeight: 1.415,
  paragraphGap: 0.575,
  flavorGap: 1.2,
  barOffset: 0.98,
  symbolSize: 1.18,
  symbolDrop: 0.04,
  symbolGap: 0.06,
  ptPadding: 8,
};

export interface RulesContent {
  rules: string;
  flavor: string;
}

// Part of the text box with its own text, centred between `top` and `bottom`
// (px at 744x1040). Most cards have one; mutate cards set the mutate ability
// on a band of its own above the rest.
export interface RulesSection {
  content: RulesContent;
  top: number;
  bottom: number;
}

type Piece =
  | { kind: "text"; text: string; italic: boolean }
  | { kind: "symbol"; code: string };

// A word is the stuff between spaces; it may mix text and symbols, like "{T}:".
interface Word {
  pieces: Piece[];
  // Whether the space before this word is italic.
  italicSpace: boolean;
}

interface Paragraph {
  words: Word[];
  // Flavor text lines break without paragraph spacing.
  tight: boolean;
}

interface Block {
  paragraphs: Paragraph[];
}

const SYMBOL = /\{([^}]+)\}/g;

// Scryfall's file name for a symbol, e.g. "W/U" -> "WU".
export const symbolFile = (code: string) =>
  code.toUpperCase().replace(/\//g, "");

export function symbolCodes(text: string): string[] {
  return [...new Set([...text.matchAll(SYMBOL)].map((m) => symbolFile(m[1])))];
}

function splitWord(
  raw: string,
  italicAt: (i: number) => boolean,
  offset: number,
): Piece[] {
  const pieces: Piece[] = [];
  let last = 0;
  for (const m of raw.matchAll(SYMBOL)) {
    const i = m.index!;
    if (i > last) pushText(pieces, raw.slice(last, i), italicAt, offset + last);
    pieces.push({ kind: "symbol", code: symbolFile(m[1]) });
    last = i + m[0].length;
  }
  if (last < raw.length)
    pushText(pieces, raw.slice(last), italicAt, offset + last);
  return pieces;
}

// Splits text into runs of the same style.
function pushText(
  pieces: Piece[],
  text: string,
  italicAt: (i: number) => boolean,
  offset: number,
) {
  let start = 0;
  for (let i = 1; i <= text.length; i++) {
    if (
      i === text.length ||
      italicAt(offset + i) !== italicAt(offset + start)
    ) {
      pieces.push({
        kind: "text",
        text: text.slice(start, i),
        italic: italicAt(offset + start),
      });
      start = i;
    }
  }
}

function parseParagraph(line: string, allItalic: boolean, tight: boolean) {
  // Reminder text (in parentheses) and ability words ("Landfall — ") are
  // italic in rules text.
  const italic = new Array<boolean>(line.length).fill(allItalic);
  if (!allItalic) {
    let depth = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "(") depth++;
      italic[i] = depth > 0;
      if (line[i] === ")") depth = Math.max(0, depth - 1);
    }
    const abilityWord = line.match(/^([^—(]+?) — /);
    if (abilityWord)
      for (let i = 0; i < abilityWord[1].length; i++) italic[i] = true;
  }
  const italicAt = (i: number) => italic[Math.min(i, line.length - 1)];

  const words: Word[] = [];
  let pos = 0;
  for (const raw of line.split(" ")) {
    if (raw)
      words.push({
        pieces: splitWord(raw, italicAt, pos),
        italicSpace: pos > 0 && italicAt(pos - 1),
      });
    pos += raw.length + 1;
  }
  return { words, tight };
}

// Cards are printed with curly quotes and apostrophes; Scryfall's text and
// most keyboards produce straight ones.
const typographic = (text: string) =>
  text
    .replace(/(^|[\s(—])"/g, "$1“")
    .replace(/"/g, "”")
    .replace(/(^|[\s(—])'/g, "$1‘")
    .replace(/'/g, "’");

function parse(content: RulesContent): Block[] {
  const blocks: Block[] = [];
  const rules = typographic(content.rules).trim();
  if (rules)
    blocks.push({
      paragraphs: rules
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => parseParagraph(l.trim(), false, false)),
    });
  const flavor = typographic(content.flavor).trim();
  if (flavor)
    blocks.push({
      paragraphs: flavor
        .split("\n")
        .filter((l) => l.trim())
        .map((l, i) => parseParagraph(l.trim(), true, i > 0)),
    });
  return blocks;
}

interface LaidOutLine {
  words: Word[];
  // Relative to the first line's baseline.
  baseline: number;
  // Where to draw the flavor bar, relative to the first baseline, if it goes
  // above this line.
  barAt: number | null;
}

interface Layout {
  lines: LaidOutLine[];
  // From the first line's cap height to the last baseline.
  height: number;
  fits: boolean;
}

export interface PtObstacle {
  x0: number;
  y0: number;
}

// Pairs that the printed cards set tighter than the font does on its own,
// with the adjustment as a fraction of the font size.
const KERNING: Record<string, number> = {
  ".”": -0.12,
  ",”": -0.12,
  ".’": -0.12,
  ",’": -0.12,
  "!”": -0.08,
  "?”": -0.08,
};

function fontSize(ctx: CanvasRenderingContext2D) {
  return parseFloat(ctx.font.match(/([\d.]+)px/)![1]);
}

function measureRun(ctx: CanvasRenderingContext2D, text: string) {
  let width = ctx.measureText(text).width;
  for (let i = 1; i < text.length; i++)
    width += (KERNING[text[i - 1] + text[i]] ?? 0) * fontSize(ctx);
  return width;
}

function drawRun(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
) {
  let start = 0;
  for (let i = 1; i <= text.length; i++) {
    const kern = i < text.length ? KERNING[text[i - 1] + text[i]] : undefined;
    if (i === text.length || kern !== undefined) {
      const part = text.slice(start, i);
      ctx.fillText(part, x, y);
      x += ctx.measureText(part).width + (kern ?? 0) * fontSize(ctx);
      start = i;
    }
  }
}

export function drawRulesText(
  ctx: CanvasRenderingContext2D,
  sections: RulesSection[],
  ink: RGB,
  symbols: Map<string, HTMLImageElement>,
  pt: PtObstacle | null,
  layout: RulesLayout = RULES,
) {
  const scale = ctx.canvas.height / 1040;
  const L: RulesLayout = {
    ...layout,
    originX: layout.originX * scale,
    rightX: layout.rightX * scale,
    maxCap: layout.maxCap * scale,
    minCap: layout.minCap * scale,
    ptPadding: layout.ptPadding * scale,
  };
  const parts = sections
    .map((s) => ({
      blocks: parse(s.content),
      top: s.top * scale,
      bottom: s.bottom * scale,
    }))
    .filter((part) => part.blocks.length);
  if (!parts.length) return;

  const widthOf = (word: Word, cap: number) => {
    let width = 0;
    for (const piece of word.pieces) {
      if (piece.kind === "symbol") {
        width += cap * (L.symbolSize + L.symbolGap);
      } else {
        setFont(ctx, piece.italic ? ITALIC : ROMAN, cap);
        width += measureRun(ctx, piece.text);
      }
    }
    return width;
  };
  const spaceOf = (italic: boolean, cap: number) => {
    setFont(ctx, italic ? ITALIC : ROMAN, cap);
    return ctx.measureText(" ").width;
  };

  // Lays a part's text out with its first baseline at `first`, wrapping lines
  // that would run into the P/T box.
  const layOut = (
    { blocks, top, bottom }: (typeof parts)[number],
    cap: number,
    first: number,
  ): Layout => {
    const lines: LaidOutLine[] = [];
    const pitch = cap * L.lineHeight;
    let y = -pitch;
    let fits = true;
    blocks.forEach((block, b) => {
      let barAt: number | null = null;
      if (b > 0) {
        barAt = y + cap * L.barOffset;
        y += cap * L.flavorGap;
      }
      block.paragraphs.forEach((para, p) => {
        if (p > 0 && !para.tight) y += cap * L.paragraphGap;
        y += pitch;
        const limitAt = (baseline: number) =>
          pt && first + baseline + cap * 0.3 > pt.y0 - L.ptPadding
            ? Math.min(L.rightX, pt.x0 - L.ptPadding)
            : L.rightX;
        let line: Word[] = [];
        let width = 0;
        const flush = () => {
          lines.push({ words: line, baseline: y, barAt });
          barAt = null;
        };
        for (const word of para.words) {
          const ww = widthOf(word, cap);
          const sw = line.length ? spaceOf(word.italicSpace, cap) : 0;
          if (line.length && L.originX + width + sw + ww > limitAt(y)) {
            flush();
            y += pitch;
            line = [word];
            width = ww;
          } else {
            line.push(word);
            width += sw + ww;
          }
          if (L.originX + ww > limitAt(y)) fits = false;
        }
        flush();
      });
    });
    const height = y + cap;
    return { lines, height, fits: fits && height <= bottom - top };
  };

  // Shrink the text until every part fits, so they all share one size.
  let cap = L.maxCap;
  const layOutAll = () =>
    parts.map((part) => layOut(part, cap, part.top + cap));
  let results = layOutAll();
  while (results.some((r) => !r.fits) && cap > L.minCap) {
    cap -= 0.25 * scale;
    results = layOutAll();
  }

  const fill = `rgb(${ink.join(",")})`;
  ctx.textBaseline = "alphabetic";
  parts.forEach((part, i) => {
    // Centre each part vertically. Centring moves the lines, which can change
    // what wraps around the P/T box, so settle it.
    let result = results[i];
    let first = part.top + cap;
    for (let j = 0; j < 3; j++) {
      const centred =
        part.top +
        Math.max(0, (part.bottom - part.top - result.height) / 2) +
        cap;
      if (Math.abs(centred - first) < 0.5) break;
      const moved = layOut(part, cap, centred);
      if (!moved.fits) break;
      first = centred;
      result = moved;
    }
    drawLines(result, first);
  });

  function drawLines(result: Layout, first: number) {
    for (const line of result.lines) {
      const baseline = first + line.baseline;
      if (line.barAt !== null)
        drawFlavorBar(ctx, L.originX, L.rightX, first + line.barAt, ink, scale);
      let x = L.originX;
      line.words.forEach((word, i) => {
        if (i > 0) x += spaceOf(word.italicSpace, cap);
        for (const piece of word.pieces) {
          if (piece.kind === "symbol") {
            const size = cap * L.symbolSize;
            const img = symbols.get(piece.code);
            const sy = baseline + cap * L.symbolDrop - size;
            if (img) ctx.drawImage(img, x, sy, size, size);
            x += cap * (L.symbolSize + L.symbolGap);
          } else {
            setFont(ctx, piece.italic ? ITALIC : ROMAN, cap);
            ctx.fillStyle = fill;
            drawRun(ctx, piece.text, x, baseline);
            x += measureRun(ctx, piece.text);
          }
        }
      });
    }
  }
}

// The thin rule between rules and flavor text: a soft shadow over a darker
// line and a faint highlight, fading out at both ends, as printed.
function drawFlavorBar(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y: number,
  ink: RGB,
  scale: number,
) {
  const along = (alpha: number) => {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, `rgba(${ink.join(",")},0)`);
    g.addColorStop(0.1, `rgba(${ink.join(",")},${alpha})`);
    g.addColorStop(0.9, `rgba(${ink.join(",")},${alpha})`);
    g.addColorStop(1, `rgba(${ink.join(",")},0)`);
    return g;
  };
  const rows: [number, number][] = [
    [-4, 0.04],
    [-3, 0.07],
    [-2, 0.1],
    [-1, 0.22],
    [0, 0.2],
  ];
  for (const [dy, alpha] of rows) {
    ctx.fillStyle = along(alpha);
    ctx.fillRect(x0, y + dy * scale, x1 - x0, scale);
  }
  const highlight = ctx.createLinearGradient(x0, 0, x1, 0);
  highlight.addColorStop(0, "rgba(255,255,255,0)");
  highlight.addColorStop(0.1, "rgba(255,255,255,0.35)");
  highlight.addColorStop(0.9, "rgba(255,255,255,0.35)");
  highlight.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = highlight;
  ctx.fillRect(x0, y + 2 * scale, x1 - x0, scale);
}
