import { fitLine, LineFit, setFont } from "./fitLine";
import {
  ALT_PLATE,
  ART_BOX,
  MANA_SYMBOL,
  MUTATE_BAND_PADDING,
  MUTATE_BAND_STEP,
  NAME,
  PT_BOX,
  Rect,
  SET_SYMBOL,
  TEXT_BOX,
  TITLE_BAR,
  TITLE_TEXT_BAND,
  TYPE_BAR,
  TYPE_LINE,
  TYPE_TEXT_BAND,
} from "./frameGeometry";
import {
  analyseInk,
  eraseInk,
  findArtBox,
  horizontalRuleRows,
  InkAnalysis,
  inkColor,
  leadingText,
  luminance,
  Region,
  RGB,
} from "./pixels";
import { drawRulesText, RULES, RulesContent, RulesSection } from "./textBox";

export type PlateStyle = "dark" | "light";

export interface FrameOptions {
  // The card's printed name and type line, used to measure how this card's
  // text was set so the new text matches it.
  originalName: string;
  originalType: string;
  newName: string;
  newType: string;
  altName: string;
  plateStyle: PlateStyle;
  removeArt: boolean;
  // Replaces everything in the text box; null keeps the printed text.
  rulesText: RulesContent | null;
  hasPowerToughness: boolean;
  // Mana symbol images by Scryfall code, e.g. "T", "G", "WU".
  symbols: Map<string, HTMLImageElement>;
}

export interface FrameResult {
  canvas: HTMLCanvasElement;
  // False when the printed name or type line couldn't be lined up with the
  // font, which means this printing uses a different frame layout.
  textMatched: boolean;
  // The art window on this scan, with x1 / y1 exclusive.
  artBox: Region;
}

const NAME_FONT = "{size} Beleren";
const ALT_FONT = "italic {size} MPlantin";
// How far (in luminance) a pixel must stray from its row's background to count
// as ink. The text box's texture is calmer and its flavor bar faint.
const BAR_INK_THRESHOLD = 40;
const TEXT_BOX_INK_THRESHOLD = 30;

export async function loadFrameFonts() {
  await Promise.all([
    document.fonts.load("28px Beleren"),
    document.fonts.load("20px MPlantin"),
    document.fonts.load("italic 20px MPlantin"),
  ]);
}

export const toPx = (r: Rect, w: number, h: number): Region => ({
  x0: Math.round(r.x0 * w),
  y0: Math.round(r.y0 * h),
  x1: Math.round(r.x1 * w),
  y1: Math.round(r.y1 * h),
});

const startFit = (
  f: { originX: number; baseline: number; capHeight: number; scaleX: number },
  w: number,
  h: number,
): LineFit => ({
  originX: f.originX * w,
  baseline: f.baseline * h,
  capHeight: f.capHeight * h,
  scaleX: f.scaleX,
});

export function renderCardFrame(
  img: HTMLImageElement,
  options: FrameOptions,
): FrameResult {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const original = ctx.getImageData(0, 0, w, h);

  const title = analyseTitle(original, w, h);
  const type = analyseType(original, w, h);

  // A copy with the name and type line erased, to fit the printed text against
  // and to copy clean bars from.
  const erased = document.createElement("canvas");
  erased.width = w;
  erased.height = h;
  const erasedCtx = erased.getContext("2d", { willReadFrequently: true })!;
  erasedCtx.drawImage(canvas, 0, 0);
  eraseInk(erasedCtx, original, title.ink, title.erase, "rows");
  eraseInk(erasedCtx, original, type.ink, type.erase, "rows");

  const nameFit = fitLine(
    erasedCtx,
    original,
    options.originalName,
    NAME_FONT,
    title.fitRegion,
    startFit(NAME, w, h),
    title.inkColor,
  );
  const typeFit = fitLine(
    erasedCtx,
    original,
    options.originalType,
    NAME_FONT,
    type.fitRegion,
    startFit(TYPE_LINE, w, h),
    type.inkColor,
  );

  const newName = options.newName.trim();
  if (newName) {
    copyRegion(ctx, erased, title.erase);
    drawLine(
      ctx,
      newName,
      NAME_FONT,
      nameFit ?? startFit(NAME, w, h),
      title.limit - 0.016 * w,
      title.inkColor,
    );
  }

  const newType = options.newType.trim();
  if (newType) {
    copyRegion(ctx, erased, type.erase);
    drawLine(
      ctx,
      newType,
      NAME_FONT,
      typeFit ?? startFit(TYPE_LINE, w, h),
      type.limit - 0.016 * w,
      type.inkColor,
    );
  }

  if (options.rulesText) replaceRulesText(ctx, original, options);

  const artBox = findArtBox(original, toPx(ART_BOX, w, h));
  if (options.removeArt)
    ctx.clearRect(
      artBox.x0,
      artBox.y0,
      artBox.x1 - artBox.x0,
      artBox.y1 - artBox.y0,
    );

  const altName = options.altName.trim();
  if (altName) {
    // The plate hangs from the title bar's outline, wherever this scan has it.
    const dy = title.barBottom + 1 - ALT_PLATE.top * h;
    drawAltPlate(ctx, original, erased, altName, options.plateStyle, title, dy);
  }

  const textMatched =
    (!newName || !options.originalName || nameFit !== null) &&
    (!newType || !options.originalType || typeFit !== null);
  return { canvas, textMatched, artBox };
}

function copyRegion(
  ctx: CanvasRenderingContext2D,
  from: HTMLCanvasElement,
  r: Region,
) {
  const rw = r.x1 - r.x0 + 1;
  const rh = r.y1 - r.y0 + 1;
  ctx.drawImage(from, r.x0, r.y0, rw, rh, r.x0, r.y0, rw, rh);
}

interface BarAnalysis {
  ink: InkAnalysis;
  // Where the old text is erased and fitted.
  erase: Region;
  fitRegion: Region;
  // New text must end before this x (the mana cost or set symbol).
  limit: number;
  inkColor: RGB;
}

interface TitleAnalysis extends BarAnalysis {
  // Left edge of the mana cost, or null for cards without one.
  manaLeft: number | null;
  outlineColor: RGB;
  // Last row of the title bar's bottom outline.
  barBottom: number;
}

// The ink search is kept clear of the bar's rounded ends, whose shading would
// read as ink.
function barRegion(
  bar: Rect,
  band: { y0: number; y1: number },
  w: number,
  h: number,
): Region {
  return {
    x0: Math.round(bar.x0 * w) + 11,
    x1: Math.round(bar.x1 * w) - 8,
    y0: Math.round(band.y0 * h),
    y1: Math.round(band.y1 * h),
  };
}

// Works out the erase/fit areas once the text's right edge and the start of
// whatever follows it (mana cost or set symbol) are known.
function barText(
  data: ImageData,
  ink: InkAnalysis,
  textRight: number | null,
  limit: number,
): BarAnalysis {
  const right = textRight ?? ink.x0;
  return {
    ink,
    erase: { ...ink, x1: Math.min(ink.x1, limit - 4) },
    fitRegion: { ...ink, x1: Math.min(right + 12, limit - 1) },
    limit,
    inkColor: inkColor(data, ink, right, [0, 0, 0]),
  };
}

function analyseTitle(data: ImageData, w: number, h: number): TitleAnalysis {
  const d = data.data;
  const ink = analyseInk(
    data,
    barRegion(TITLE_BAR, TITLE_TEXT_BAND, w, h),
    BAR_INK_THRESHOLD,
  );
  const { clusters, x1 } = ink;

  // Mana symbols are a run of circle-sized clusters ending at the right.
  // Symbols whose shadows touch (as on some frames) merge into one cluster a
  // whole number of symbols wide.
  const minW = MANA_SYMBOL.minWidth * w;
  const maxW = MANA_SYMBOL.maxWidth * w;
  const minH = MANA_SYMBOL.minHeight * h;
  const maxGap = MANA_SYMBOL.maxGap * w;
  const symbolsWide = (width: number) => {
    for (let k = 1; k * minW <= width; k++)
      if (width <= k * maxW + (k - 1) * maxGap) return true;
    return false;
  };
  let manaLeft: number | null = null;
  for (let i = clusters.length - 1; i >= 0; i--) {
    const c = clusters[i];
    const isSymbol =
      symbolsWide(c.right - c.left + 1) && c.bottom - c.top + 1 >= minH;
    const touchesPrevious =
      manaLeft === null
        ? x1 - c.right <= maxGap
        : manaLeft - c.right - 1 <= maxGap;
    if (!isSymbol || !touchesPrevious) break;
    manaLeft = c.left;
  }

  // Anything after the name belongs to the mana cost, even if it wasn't
  // recognised as a symbol (e.g. a symbol's shadow), so it is never erased.
  const name = leadingText(clusters, NAME.maxWordGap * w, manaLeft ?? Infinity);
  if (name.next < clusters.length)
    manaLeft = Math.min(manaLeft ?? Infinity, clusters[name.next].left);

  // The title bar's bottom outline: the darkest pixel around its lower edge,
  // and the rows below it that are just as dark.
  const ox = Math.round(w / 2);
  const oyBar = Math.round(TITLE_BAR.y1 * h);
  let outlineY = oyBar;
  for (let y = oyBar - 3; y <= oyBar + 3; y++)
    if (luminance(d, (y * w + ox) * 4) < luminance(d, (outlineY * w + ox) * 4))
      outlineY = y;
  const oo = (outlineY * w + ox) * 4;
  const outlineColor: RGB = [d[oo], d[oo + 1], d[oo + 2]];
  let barBottom = outlineY;
  while (
    barBottom < outlineY + 4 &&
    luminance(d, ((barBottom + 1) * w + ox) * 4) < luminance(d, oo) + 40
  )
    barBottom++;

  return {
    ...barText(data, ink, name.right, manaLeft ?? Math.round(TITLE_BAR.x1 * w)),
    manaLeft,
    outlineColor,
    barBottom,
  };
}

function analyseType(data: ImageData, w: number, h: number): BarAnalysis {
  const ink = analyseInk(
    data,
    barRegion(TYPE_BAR, TYPE_TEXT_BAND, w, h),
    BAR_INK_THRESHOLD,
  );
  const { clusters, x1 } = ink;

  // The set symbol is the group of clusters against the bar's right end.
  let symbolLeft: number | null = null;
  const last = clusters[clusters.length - 1];
  if (last && x1 - last.right <= SET_SYMBOL.maxEndGap * w) {
    symbolLeft = last.left;
    for (let i = clusters.length - 2; i >= 0; i--) {
      if (symbolLeft - clusters[i].right - 1 > SET_SYMBOL.maxGap * w) break;
      symbolLeft = clusters[i].left;
    }
  }

  const text = leadingText(
    clusters,
    NAME.maxWordGap * w,
    symbolLeft ?? Infinity,
  );
  let limit = symbolLeft ?? Math.round(TYPE_BAR.x1 * w);
  if (text.next < clusters.length)
    limit = Math.min(limit, clusters[text.next].left);

  return barText(data, ink, text.right, limit);
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
  fit: LineFit,
  limit: number,
  ink: RGB,
) {
  setFont(ctx, font, fit.capHeight);
  const inkRight = ctx.measureText(text).actualBoundingBoxRight;
  // Long text gets squeezed further so it stops short of the symbols.
  const scaleX = Math.min(fit.scaleX, (limit - fit.originX) / inkRight);

  ctx.save();
  ctx.translate(fit.originX, fit.baseline);
  ctx.scale(scaleX, 1);
  ctx.fillStyle = `rgb(${ink.join(",")})`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function replaceRulesText(
  ctx: CanvasRenderingContext2D,
  original: ImageData,
  options: FrameOptions,
) {
  const w = original.width;
  const h = original.height;
  const box = toPx(TEXT_BOX, w, h);
  // Kept off the box's shaded edges.
  const region = {
    x0: box.x0 + 2,
    y0: box.y0 + 2,
    x1: box.x1 - 3,
    y1: box.y1 - 2,
  };
  const pt = options.hasPowerToughness ? toPx(PT_BOX, w, h) : null;
  const inPt = (x: number, y: number) =>
    pt !== null && x >= pt.x0 && y >= pt.y0;

  const ink = analyseInk(original, region, TEXT_BOX_INK_THRESHOLD);
  const colour = inkColor(original, ink, region.x1, [0, 0, 0]);
  const flavorBar = horizontalRuleRows(original, ink);
  const content = options.rulesText!;
  const band = findMutateBand(ink);
  if (!band) {
    eraseInk(ctx, original, ink, region, "smooth", inPt, flavorBar);
    drawRulesText(
      ctx,
      [{ content, top: RULES.top, bottom: RULES.bottom }],
      colour,
      options.symbols,
      pt,
    );
    return;
  }

  // The band and the rest of the box are erased separately, so neither is
  // filled from the other, and the edge between them is left alone. The
  // edge's shadow would otherwise pass for a flavor bar.
  for (const y of [...flavorBar])
    if (y >= band.bandBottom - 8 && y <= band.restTop + 8) flavorBar.delete(y);
  eraseInk(ctx, original, ink, { ...region, y1: band.bandBottom }, "smooth");
  eraseInk(
    ctx,
    original,
    ink,
    { ...region, y0: band.restTop },
    "smooth",
    inPt,
    flavorBar,
  );

  // The first ability (the mutate cost) goes on the band.
  const [first, ...rest] = content.rules.trim().split("\n");
  const scale = 1040 / h;
  const padding = MUTATE_BAND_PADDING * 1040;
  const sections: RulesSection[] = [
    {
      content: { rules: first, flavor: "" },
      top: RULES.top,
      bottom: band.bandBottom * scale - padding,
    },
    {
      content: { rules: rest.join("\n"), flavor: content.flavor },
      top: band.restTop * scale + padding,
      bottom: RULES.bottom,
    },
  ];
  drawRulesText(ctx, sections, colour, options.symbols, pt);
}

// Mutate cards set their mutate ability on a darker band across the top of the
// text box. Finds the last row of the band and the first of the box below it,
// from the biggest step in the box's background.
function findMutateBand(
  ink: InkAnalysis,
): { bandBottom: number; restTop: number } | null {
  const m = ink.rowMedians;
  const reach = 12;
  const median = (from: number, to: number) => {
    const v = m.slice(from, to).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  let best = { step: 0, at: 0, above: 0, below: 0 };
  for (
    let i = Math.round(m.length * 0.15);
    i < Math.round(m.length * 0.85);
    i++
  ) {
    const above = median(i - reach, i - 2);
    const below = median(i + 3, i + reach);
    if (Math.abs(below - above) > best.step)
      best = { step: Math.abs(below - above), at: i, above, below };
  }
  if (best.step < MUTATE_BAND_STEP) return null;

  // Between the two is a soft shadow, which belongs to neither.
  const close = (v: number, level: number) => Math.abs(v - level) < 15;
  let bandBottom = best.at;
  while (bandBottom > 0 && !close(m[bandBottom], best.above)) bandBottom--;
  let restTop = best.at;
  while (restTop < m.length - 1 && !close(m[restTop], best.below)) restTop++;
  return { bandBottom: ink.y0 + bandBottom, restTop: ink.y0 + restTop };
}

// Outline of the plate, shrunk inwards by `inset` px. The ends are concave
// quarter circles centred below the plate's top corners.
function platePath(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dy: number,
  inset: number,
) {
  const top = ALT_PLATE.top * h + dy;
  const depth = ALT_PLATE.depth * h;
  const cy = top + depth;
  const cxL = ALT_PLATE.arcCenterX * w;
  const cxR = w - cxL;
  const r = depth + inset;
  const a = Math.asin(inset / r);
  ctx.beginPath();
  ctx.moveTo(cxL, cy - r);
  ctx.arc(cxL, cy, r, -Math.PI / 2, -a);
  ctx.lineTo(cxR - r * Math.cos(a), cy - inset);
  ctx.arc(cxR, cy, r, -Math.PI + a, -Math.PI / 2);
  ctx.lineTo(cxR, top - 2);
  ctx.lineTo(cxL, top - 2);
  ctx.closePath();
}

// One row of frame colour for the plate's rim, averaged over a few rows above
// the title bar. Columns near the ends are clamped inwards, since above the
// bar's rounded corners there's only its outline.
function rimStrip(
  original: ImageData,
  x0: number,
  width: number,
  margin: number,
  dy: number,
) {
  const w = original.width;
  const h = original.height;
  const d = original.data;
  const sy0 = Math.round(ALT_PLATE.rimSample.y0 * h + dy);
  const sy1 = Math.round(ALT_PLATE.rimSample.y1 * h + dy);
  const strip = document.createElement("canvas");
  strip.width = Math.round(width);
  strip.height = 1;
  const sctx = strip.getContext("2d")!;
  const row = sctx.createImageData(strip.width, 1);
  for (let i = 0; i < strip.width; i++) {
    const x = Math.round(Math.min(Math.max(x0 + i, margin), w - margin));
    const sum = [0, 0, 0];
    for (let y = sy0; y <= sy1; y++)
      for (let c = 0; c < 3; c++) sum[c] += d[(y * w + x) * 4 + c];
    for (let c = 0; c < 3; c++) row.data[i * 4 + c] = sum[c] / (sy1 - sy0 + 1);
    row.data[i * 4 + 3] = 255;
  }
  sctx.putImageData(row, 0, 0);
  return strip;
}

function drawAltPlate(
  ctx: CanvasRenderingContext2D,
  original: ImageData,
  // The card with its name erased, for sampling clean title bar.
  erased: HTMLCanvasElement,
  altName: string,
  style: PlateStyle,
  t: TitleAnalysis,
  dy: number,
) {
  const w = erased.width;
  const h = erased.height;
  const top = ALT_PLATE.top * h + dy;
  const depth = ALT_PLATE.depth * h;
  const bottom = top + depth;
  const cxL = ALT_PLATE.arcCenterX * w;
  const spanX0 = cxL - depth;
  const spanW = w - 2 * spanX0;
  const outer = ALT_PLATE.outerOutline * h;
  const rim = ALT_PLATE.rim * h;
  const inner = ALT_PLATE.innerOutline * h;
  const outline = `rgb(${t.outlineColor.join(",")})`;

  // A clean column of the title bar, used to fill a light plate.
  let barSnapshot: HTMLCanvasElement | null = null;
  if (style === "light") {
    barSnapshot = document.createElement("canvas");
    barSnapshot.width = 1;
    barSnapshot.height = h;
    const cleanX = Math.round((t.ink.x0 + t.limit) / 2);
    barSnapshot
      .getContext("2d")!
      .drawImage(erased, cleanX, 0, 1, h, 0, 0, 1, h);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, w, h - top);
  ctx.clip();

  platePath(ctx, w, h, dy, 0);
  ctx.fillStyle = outline;
  ctx.fill();

  // The rim takes on the frame's own colour, sampled just above the title bar.
  ctx.save();
  platePath(ctx, w, h, dy, outer);
  ctx.clip();
  ctx.drawImage(
    rimStrip(original, spanX0, spanW, cxL + depth + 0.01 * w, dy),
    spanX0,
    top,
    spanW,
    depth,
  );
  ctx.restore();

  platePath(ctx, w, h, dy, outer + rim);
  ctx.fillStyle = outline;
  ctx.fill();

  ctx.save();
  platePath(ctx, w, h, dy, outer + rim + inner);
  ctx.clip();
  if (barSnapshot) {
    const by0 = TITLE_BAR.y0 * h + dy;
    const by1 = TITLE_BAR.y1 * h + dy;
    ctx.drawImage(
      barSnapshot,
      0,
      by0,
      1,
      by1 - by0,
      0,
      top,
      w,
      depth - outer - rim - inner,
    );
  } else {
    ctx.fillStyle = "rgb(13,13,14)";
    ctx.fillRect(0, top, w, depth);
  }
  ctx.restore();
  ctx.restore();

  setFont(ctx, ALT_FONT, ALT_PLATE.capHeight * h);
  const m = ctx.measureText(altName);
  const inkWidth = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const maxWidth = w - 2 * (cxL + depth + 0.03 * w);
  const scaleX = Math.min(1, maxWidth / inkWidth);

  ctx.save();
  ctx.translate(w / 2, bottom - ALT_PLATE.baselineFromBottom * h);
  ctx.scale(scaleX, 1);
  ctx.fillStyle =
    style === "light" ? `rgb(${t.inkColor.join(",")})` : "rgb(255,255,255)";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(altName, -inkWidth / 2 + m.actualBoundingBoxLeft, 0);
  ctx.restore();
}
