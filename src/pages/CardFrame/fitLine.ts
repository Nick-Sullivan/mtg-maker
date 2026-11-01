import { Region, RGB } from "./pixels";

// How a line of text is set on a particular card, in px.
export interface LineFit {
  originX: number;
  baseline: number;
  capHeight: number;
  scaleX: number;
}

const capRatios = new Map<string, number>();

// `font` is a CSS font with `{size}` where the size goes, e.g.
// "italic {size} MPlantin". Sizes are chosen by cap height, which is what can
// be measured on a card.
export function setFont(
  ctx: CanvasRenderingContext2D,
  font: string,
  capHeight: number,
) {
  let ratio = capRatios.get(font);
  if (ratio === undefined) {
    ctx.font = font.replace("{size}", "100px");
    ratio = ctx.measureText("H").actualBoundingBoxAscent / 100;
    // Only cache once the real font has loaded, not a fallback.
    if (document.fonts.check(font.replace("{size}", "100px")))
      capRatios.set(font, ratio);
  }
  ctx.font = font.replace("{size}", `${capHeight / ratio}px`);
}

// Scans aren't all cropped identically and each line is squeezed a little
// differently, so the printed text is redrawn over the erased background and
// its position, size and squeeze are nudged until it lines up with the
// original pixels. Returns null if it never lines up (a different frame or
// font, or the wrong text).
export function fitLine(
  erasedCtx: CanvasRenderingContext2D,
  original: ImageData,
  text: string,
  font: string,
  region: Region,
  start: LineFit,
  ink: RGB,
): LineFit | null {
  const w = original.width;
  const { x0, y0 } = region;
  const rw = region.x1 - x0 + 1;
  const rh = region.y1 - y0 + 1;
  if (rw < 10 || rh < 5 || !text) return null;

  const background = erasedCtx.getImageData(x0, y0, rw, rh);
  const target = new Uint8ClampedArray(rw * rh * 4);
  for (let y = 0; y < rh; y++) {
    const from = ((y0 + y) * w + x0) * 4;
    target.set(original.data.subarray(from, from + rw * 4), y * rw * 4);
  }

  const scratch = document.createElement("canvas");
  scratch.width = rw;
  scratch.height = rh;
  const sctx = scratch.getContext("2d", { willReadFrequently: true })!;
  sctx.fillStyle = `rgb(${ink.join(",")})`;

  const error = (data: Uint8ClampedArray) => {
    let sum = 0;
    for (let i = 0; i < data.length; i += 4)
      sum +=
        Math.abs(data[i] - target[i]) +
        Math.abs(data[i + 1] - target[i + 1]) +
        Math.abs(data[i + 2] - target[i + 2]);
    return sum;
  };
  const score = (f: LineFit) => {
    sctx.putImageData(background, 0, 0);
    setFont(sctx, font, f.capHeight);
    sctx.save();
    sctx.translate(f.originX - x0, f.baseline - y0);
    sctx.scale(f.scaleX, 1);
    sctx.fillText(text, 0, 0);
    sctx.restore();
    return error(sctx.getImageData(0, 0, rw, rh).data);
  };

  let best = start;
  let bestScore = score(start);

  // Coarse search over position first, as that's where scans differ most.
  const reach = Math.round(0.008 * w);
  for (let dx = -reach; dx <= reach; dx++)
    for (let dy = -reach; dy <= reach; dy++) {
      const f = {
        ...start,
        originX: start.originX + dx,
        baseline: start.baseline + dy,
      };
      const s = score(f);
      if (s < bestScore) {
        best = f;
        bestScore = s;
      }
    }

  // Then refine every parameter with a shrinking step.
  const steps: Record<keyof LineFit, number> = {
    originX: 0.5,
    baseline: 0.5,
    capHeight: 0.5,
    scaleX: 0.01,
  };
  for (let round = 0; round < 4; round++) {
    let improved = true;
    while (improved) {
      improved = false;
      for (const key of Object.keys(steps) as (keyof LineFit)[])
        for (const dir of [-1, 1]) {
          const f = { ...best, [key]: best[key] + dir * steps[key] };
          const s = score(f);
          if (s < bestScore) {
            best = f;
            bestScore = s;
            improved = true;
          }
        }
    }
    for (const key of Object.keys(steps) as (keyof LineFit)[]) steps[key] /= 2;
  }

  // Long lines carry more residual error, but text that genuinely lines up
  // still explains most of the ink; the wrong frame or text does not.
  const blank = error(background.data);
  const plausible =
    bestScore < blank * 0.8 &&
    Math.abs(best.capHeight / start.capHeight - 1) < 0.12 &&
    Math.abs(best.scaleX - 1) < 0.08;
  return plausible ? best : null;
}
