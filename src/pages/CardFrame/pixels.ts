// Pixel-level helpers for finding and removing printed text on a card scan.

export type RGB = [number, number, number];

// Inclusive pixel bounds.
export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Cluster {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface InkAnalysis extends Region {
  // Background luminance of each row, i.e. its median.
  rowMedians: number[];
  threshold: number;
  // Runs of columns that contain ink, left to right.
  clusters: Cluster[];
}

export const luminance = (d: Uint8ClampedArray, o: number) =>
  0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];

// A pixel is ink when it strays more than `threshold` from its row's
// background. That works for dark text on light bars and light text on dark.
export function analyseInk(
  data: ImageData,
  region: Region,
  threshold: number,
): InkAnalysis {
  const { x0, y0, x1, y1 } = region;
  const w = data.width;
  const d = data.data;

  const rowMedians: number[] = [];
  for (let y = y0; y <= y1; y++) {
    const row: number[] = [];
    for (let x = x0; x <= x1; x++) row.push(luminance(d, (y * w + x) * 4));
    row.sort((a, b) => a - b);
    rowMedians.push(row[row.length >> 1]);
  }

  // Where text covers most of a row (long lines, x-height rows) the median is
  // the ink rather than the background. Those rows take their background from
  // the nearest mostly-clean rows above and below instead, which works since
  // bars and the text box are shaded smoothly from top to bottom.
  const reliable = rowMedians.map((median, i) => {
    let ink = 0;
    for (let x = x0; x <= x1; x++)
      if (Math.abs(luminance(d, ((y0 + i) * w + x) * 4) - median) > threshold)
        ink++;
    return ink / (x1 - x0 + 1) < 0.3;
  });
  const estimated = rowMedians.map((median, i) => {
    if (reliable[i]) return median;
    let above = i - 1;
    while (above >= 0 && !reliable[above]) above--;
    let below = i + 1;
    while (below < rowMedians.length && !reliable[below]) below++;
    if (above < 0 && below >= rowMedians.length) return median;
    if (above < 0) return rowMedians[below];
    if (below >= rowMedians.length) return rowMedians[above];
    const f = (i - above) / (below - above);
    return rowMedians[above] * (1 - f) + rowMedians[below] * f;
  });
  rowMedians.splice(0, rowMedians.length, ...estimated);

  // Textured frames (e.g. Nyx) speckle the background with stray pixels that
  // pass for ink. A column needs a few ink pixels to count, and clusters only a
  // pixel or two wide are dropped, so specks don't bridge the gaps.
  const minColumnInk = Math.max(2, Math.round((3 * data.height) / 1040));
  const minClusterWidth = Math.max(2, Math.round((3 * data.width) / 744));
  const clusters: Cluster[] = [];
  let current: Cluster | null = null;
  for (let x = x0; x <= x1; x++) {
    let top = Infinity;
    let bottom = -Infinity;
    let count = 0;
    for (let y = y0; y <= y1; y++) {
      const diff = Math.abs(luminance(d, (y * w + x) * 4) - rowMedians[y - y0]);
      if (diff > threshold) {
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        count++;
      }
    }
    if (count >= minColumnInk) {
      if (current) {
        current.right = x;
        current.top = Math.min(current.top, top);
        current.bottom = Math.max(current.bottom, bottom);
      } else {
        current = { left: x, right: x, top, bottom };
      }
    } else if (current) {
      clusters.push(current);
      current = null;
    }
  }
  if (current) clusters.push(current);

  return {
    x0,
    y0,
    x1,
    y1,
    rowMedians,
    threshold,
    clusters: clusters.filter((c) => c.right - c.left + 1 >= minClusterWidth),
  };
}

// The run of clusters from the left separated by no more than a word space,
// and the index of the first cluster after it.
export function leadingText(
  clusters: Cluster[],
  maxWordGap: number,
  stopAt: number,
): { right: number | null; next: number } {
  let right: number | null = null;
  let i = 0;
  for (; i < clusters.length; i++) {
    const c = clusters[i];
    if (c.right >= stopAt) break;
    if (right !== null && c.left - right - 1 > maxWordGap) break;
    right = c.right;
  }
  return { right, next: i };
}

// The average colour of the pixels that stray furthest from the background,
// i.e. the solid centres of the strokes.
export function inkColor(
  data: ImageData,
  a: InkAnalysis,
  x1: number,
  fallback: RGB,
): RGB {
  const w = data.width;
  const d = data.data;
  let maxDiff = 0;
  for (let y = a.y0; y <= a.y1; y++)
    for (let x = a.x0; x <= x1; x++)
      maxDiff = Math.max(
        maxDiff,
        Math.abs(luminance(d, (y * w + x) * 4) - a.rowMedians[y - a.y0]),
      );
  if (maxDiff <= a.threshold) return fallback;
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = a.y0; y <= a.y1; y++)
    for (let x = a.x0; x <= x1; x++) {
      const o = (y * w + x) * 4;
      if (
        Math.abs(luminance(d, o) - a.rowMedians[y - a.y0]) >=
        maxDiff * 0.85
      ) {
        sum[0] += d[o];
        sum[1] += d[o + 1];
        sum[2] += d[o + 2];
        count++;
      }
    }
  return sum.map((v) => Math.round(v / count)) as RGB;
}

// Rows of a thin horizontal rule, like the bar between rules and flavor text:
// rows a little darker than the rows around them, evenly across the middle of
// the box (the bar fades out at its ends), unlike rows of text, which mix ink
// and background. Includes the soft shadow and highlight either side.
export function horizontalRuleRows(
  data: ImageData,
  a: InkAnalysis,
): Set<number> {
  const w = data.width;
  const d = data.data;
  const quarter = Math.round((a.x1 - a.x0) / 4);
  const stats: { median: number; spread: number }[] = [];
  for (let y = a.y0; y <= a.y1; y++) {
    const row: number[] = [];
    for (let x = a.x0 + quarter; x <= a.x1 - quarter; x++)
      row.push(luminance(d, (y * w + x) * 4));
    row.sort((p, q) => p - q);
    const n = row.length;
    stats.push({
      median: row[n >> 1],
      spread: row[Math.floor(n * 0.75)] - row[Math.floor(n * 0.25)],
    });
  }
  const rows = new Set<number>();
  const reach = 8;
  stats.forEach(({ median, spread }, i) => {
    let around = -Infinity;
    for (
      let j = Math.max(0, i - reach);
      j <= Math.min(stats.length - 1, i + reach);
      j++
    )
      if (stats[j].spread < 40) around = Math.max(around, stats[j].median);
    if (spread < 40 && around - median > 5)
      for (let k = -3; k <= 3; k++) rows.add(a.y0 + i + k);
  });
  return rows;
}

// The art window as printed on this scan, which shifts by a few px between
// printings. Each edge of `guess` is moved to the window's black outline: the
// darkest line nearby, plus the blended pixels between it and the art. The
// innermost of the darkest lines is taken, since the frame's other outlines
// run parallel just outside. Unlike other regions, x1 and y1 are exclusive.
export function findArtBox(data: ImageData, guess: Region): Region {
  const w = data.width;
  const d = data.data;
  // How far the search reaches into the art and out into the frame.
  const inward = Math.max(2, Math.round((6 * data.height) / 1040));
  const outward = Math.max(2, Math.round((8 * data.height) / 1040));

  // `start` is the first line outside the art and `dir` points away from it.
  const edge = (vertical: boolean, start: number, dir: number) => {
    const a0 = vertical ? guess.y0 : guess.x0;
    const a1 = vertical ? guess.y1 : guess.x1;
    // The corners are left out, where the outline turns.
    const margin = Math.round((a1 - a0) / 10);
    const profile: number[] = [];
    for (let k = -inward; k <= outward; k++) {
      const p = start + dir * k;
      const line: number[] = [];
      for (let s = a0 + margin; s < a1 - margin; s += 2)
        line.push(
          luminance(d, ((vertical ? s : p) * w + (vertical ? p : s)) * 4),
        );
      line.sort((m, n) => m - n);
      profile.push(line[line.length >> 1]);
    }
    const darkest = Math.min(...profile);
    let i = profile.findIndex((v) => v <= darkest + 8);
    // Nothing inside to compare against, so the outline can't be told apart.
    if (i === 0) return start;
    const art = Math.max(...profile.slice(0, i));
    while (i > 0 && profile[i - 1] < (darkest + art) / 2) i--;
    return start + dir * (i - inward);
  };

  return {
    x0: edge(true, guess.x0 - 1, -1) + 1,
    y0: edge(false, guess.y0 - 1, -1) + 1,
    x1: edge(true, guess.x1, 1),
    y1: edge(false, guess.y1, 1),
  };
}

// Paints over every ink pixel in `region`, plus a halo for the anti-aliasing.
//  - "rows": each pixel becomes a blend of the clean background either side of
//    it on the same row. Bars are shaded horizontally, so this leaves no seam.
//  - "smooth": the holes are filled from the surrounding background at every
//    scale, then the scan's grain is added back so the patches don't look
//    airbrushed. Suits the text box, whose texture runs every way.
export function eraseInk(
  ctx: CanvasRenderingContext2D,
  original: ImageData,
  a: InkAnalysis,
  region: Region,
  mode: "rows" | "smooth",
  keep?: (x: number, y: number) => boolean,
  // Rows erased in full regardless of what they contain.
  forceRows?: Set<number>,
) {
  const w = original.width;
  const d = original.data;
  const { x0, y0 } = region;
  const cols = region.x1 - x0 + 1;
  const rows = region.y1 - y0 + 1;
  if (cols <= 0 || rows <= 0) return;
  const dilate = mode === "rows" ? 2 : 3;

  const kept = new Uint8Array(rows * cols);
  if (keep)
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++)
        if (keep(x0 + x, y0 + y)) kept[y * cols + x] = 1;

  const ink = new Uint8Array(rows * cols);
  for (let y = 0; y < rows; y++) {
    const median = a.rowMedians[y0 + y - a.y0];
    for (let x = 0; x < cols; x++) {
      const o = ((y0 + y) * w + x0 + x) * 4;
      if (Math.abs(luminance(d, o) - median) > a.threshold)
        ink[y * cols + x] = 1;
    }
  }

  const mask = new Uint8Array(rows * cols);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (!ink[y * cols + x] || kept[y * cols + x]) continue;
      for (let dy = -dilate; dy <= dilate; dy++)
        for (let dx = -dilate; dx <= dilate; dx++) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy >= 0 && yy < rows && xx >= 0 && xx < cols)
            mask[yy * cols + xx] = 1;
        }
    }
  forceRows?.forEach((y) => {
    if (y < y0 || y > region.y1) return;
    for (let x = 0; x < cols; x++) mask[(y - y0) * cols + x] = 1;
  });
  for (let p = 0; p < rows * cols; p++) if (kept[p]) mask[p] = 0;

  const out = ctx.getImageData(x0, y0, cols, rows);
  if (mode === "rows") fillRows(out.data, mask, cols, rows);
  else fillSmooth(out.data, mask, kept, cols, rows);
  ctx.putImageData(out, x0, y0);
}

function fillRows(
  o: Uint8ClampedArray,
  mask: Uint8Array,
  cols: number,
  rows: number,
) {
  for (let y = 0; y < rows; y++) {
    let x = 0;
    while (x < cols) {
      if (!mask[y * cols + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < cols && mask[y * cols + x]) x++;
      const end = x; // exclusive
      const left = start > 0 ? start - 1 : end < cols ? end : -1;
      const right = end < cols ? end : left;
      if (left < 0) continue;
      const li = (y * cols + left) * 4;
      const ri = (y * cols + right) * 4;
      for (let i = start; i < end; i++) {
        const f = (i - start + 1) / (end - start + 1);
        const p = (y * cols + i) * 4;
        for (let c = 0; c < 3; c++)
          o[p + c] = o[li + c] * (1 - f) + o[ri + c] * f;
      }
    }
  }
}

// Push-pull fill: average the known pixels down a pyramid, then fill each hole
// from the coarsest level that has data, blending back up level by level.
function fillSmooth(
  o: Uint8ClampedArray,
  mask: Uint8Array,
  kept: Uint8Array,
  cols: number,
  rows: number,
) {
  type Level = { w: number; h: number; v: Float32Array; wt: Float32Array };
  const base: Level = {
    w: cols,
    h: rows,
    v: new Float32Array(cols * rows * 3),
    wt: new Float32Array(cols * rows),
  };
  for (let p = 0; p < cols * rows; p++) {
    if (mask[p] || kept[p]) continue;
    base.wt[p] = 1;
    for (let c = 0; c < 3; c++) base.v[p * 3 + c] = o[p * 4 + c];
  }

  const levels = [base];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const f = levels[levels.length - 1];
    const nw = Math.ceil(f.w / 2);
    const nh = Math.ceil(f.h / 2);
    const n: Level = {
      w: nw,
      h: nh,
      v: new Float32Array(nw * nh * 3),
      wt: new Float32Array(nw * nh),
    };
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const p = y * f.w + x;
        const q = (y >> 1) * nw + (x >> 1);
        n.wt[q] += f.wt[p];
        for (let c = 0; c < 3; c++) n.v[q * 3 + c] += f.v[p * 3 + c] * f.wt[p];
      }
    for (let q = 0; q < nw * nh; q++) {
      if (n.wt[q] > 0) for (let c = 0; c < 3; c++) n.v[q * 3 + c] /= n.wt[q];
      n.wt[q] = Math.min(1, n.wt[q]);
    }
    levels.push(n);
  }

  for (let l = levels.length - 2; l >= 0; l--) {
    const f = levels[l];
    const cl = levels[l + 1];
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const p = y * f.w + x;
        if (f.wt[p] >= 1) continue;
        // Bilinear sample of the coarser level.
        const cx = Math.min(cl.w - 1, Math.max(0, (x - 0.5) / 2));
        const cy = Math.min(cl.h - 1, Math.max(0, (y - 0.5) / 2));
        const ix = Math.floor(cx);
        const iy = Math.floor(cy);
        const fx = cx - ix;
        const fy = cy - iy;
        const ix1 = Math.min(cl.w - 1, ix + 1);
        const iy1 = Math.min(cl.h - 1, iy + 1);
        for (let c = 0; c < 3; c++) {
          const s =
            cl.v[(iy * cl.w + ix) * 3 + c] * (1 - fx) * (1 - fy) +
            cl.v[(iy * cl.w + ix1) * 3 + c] * fx * (1 - fy) +
            cl.v[(iy1 * cl.w + ix) * 3 + c] * (1 - fx) * fy +
            cl.v[(iy1 * cl.w + ix1) * 3 + c] * fx * fy;
          f.v[p * 3 + c] = f.v[p * 3 + c] * f.wt[p] + s * (1 - f.wt[p]);
        }
        f.wt[p] = 1;
      }
  }

  // The scan's grain, measured from neighbouring clean pixels.
  let sum = 0;
  let count = 0;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x + 1 < cols; x++) {
      const p = y * cols + x;
      if (base.wt[p] === 0 || mask[p + 1] || kept[p + 1]) continue;
      const diff =
        (o[p * 4] +
          o[p * 4 + 1] +
          o[p * 4 + 2] -
          (o[p * 4 + 4] + o[p * 4 + 5] + o[p * 4 + 6])) /
        3;
      sum += diff * diff;
      count++;
    }
  const grain = count ? Math.sqrt(sum / count / 2) : 0;

  // Deterministic noise, so re-rendering doesn't shimmer.
  let seed = 0x9e3779b9;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let p = 0; p < cols * rows; p++) {
    if (!mask[p]) continue;
    // Roughly normal, with unit variance.
    const noise = (random() + random() + random() - 1.5) * 2 * grain;
    for (let c = 0; c < 3; c++) o[p * 4 + c] = base.v[p * 3 + c] + noise;
  }
}
