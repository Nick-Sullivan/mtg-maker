import { ART_BOX } from "./frameGeometry";
import { Region } from "./pixels";
import { toPx } from "./renderCardFrame";

// Where the artwork sits, in card px: its top-left corner and how much it is
// scaled from its natural size.
export interface ArtTransform {
  scale: number;
  x: number;
  y: number;
}

// The art window, matching the area the frame render clears.
export const artBoxPx = (w: number, h: number): Region => toPx(ART_BOX, w, h);

// The smallest scale that fills the art box, centred.
export function coverTransform(
  art: HTMLImageElement,
  box: Region,
): ArtTransform {
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const scale = Math.max(bw / art.naturalWidth, bh / art.naturalHeight);
  return {
    scale,
    x: box.x0 + (bw - art.naturalWidth * scale) / 2,
    y: box.y0 + (bh - art.naturalHeight * scale) / 2,
  };
}

// Scales the artwork by `factor` while keeping the point (px, py) still.
export function zoomAbout(
  t: ArtTransform,
  factor: number,
  px: number,
  py: number,
): ArtTransform {
  return {
    scale: t.scale * factor,
    x: px - (px - t.x) * factor,
    y: py - (py - t.y) * factor,
  };
}

// The artwork, cropped to the art window, with the frame drawn over it.
export function composeCard(
  frame: HTMLCanvasElement,
  art: HTMLImageElement,
  t: ArtTransform,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext("2d")!;
  const box = artBoxPx(frame.width, frame.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  ctx.clip();
  ctx.drawImage(
    art,
    t.x,
    t.y,
    art.naturalWidth * t.scale,
    art.naturalHeight * t.scale,
  );
  ctx.restore();
  ctx.drawImage(frame, 0, 0);
  return canvas;
}
