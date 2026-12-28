import type { Frame, GatePage } from "../src/gate/harness.ts";
import { FRAME_MS } from "../src/gate/numbers.ts";
import type { Box } from "../src/gate/objects.ts";

/**
 * A page whose pixels are flat rectangles in memory, for a test of drawnRead with no browser: drawnRead picks its pairs, takes
 * its shots and counts their pixels as it does on a page in Chromium, but a shot is the frame's number, and the count's Image
 * and OffscreenCanvas (stubs) paint that frame.
 */
export type Paint = [box: Box, rgb: [r: number, g: number, b: number]];
export type Painted = {
  objects: Record<string, { moves: string[] }>;
  /** What the page reports at frame `i`, and what it draws there, back to front. */
  frame: (i: number) => { values: Record<string, number>; boxes: Record<string, Box>; paints: Paint[] };
};

export const PAINTED_FRAMES = 181;
export const PAINTED_VIEW = { width: 640, height: 360 };
export const WHOLE: Box = [0, 0, PAINTED_VIEW.width, PAINTED_VIEW.height];

/** The page, and the two globals drawnRead's count needs. Both hold for the test that made them, so a file runs its tests in turn. */
export function paintedPage({ objects, frame }: Painted): { page: GatePage; globals: Record<string, unknown> } {
  const { width, height } = PAINTED_VIEW;
  const drawn = Array.from({ length: PAINTED_FRAMES }, (_, i) => frame(i));
  const frames = drawn.map(({ values, boxes }, i): Frame => ({ ms: i * FRAME_MS, scroll: 0, values, boxes }));
  const raster = (i: number) => {
    const pixels = new Uint32Array(width * height).fill(0xffffffff);
    const within = (x: number, most: number) => Math.min(most, Math.max(0, Math.round(x)));
    for (const [[x, y, w, h], [r, g, b]] of drawn[i]!.paints)
      for (let row = within(y, height); row < within(y + h, height); row++) pixels.fill(((255 << 24) | (b << 16) | (g << 8) | r) >>> 0, row * width + within(x, width), row * width + within(x + w, width));
    return new Uint8ClampedArray(pixels.buffer);
  };
  class Image {
    onload = () => {};
    naturalWidth = width;
    naturalHeight = height;
    data = new Uint8ClampedArray();
    set src(shot: string) {
      this.data = raster(Number(shot.split(",")[1]));
      queueMicrotask(() => this.onload());
    }
  }
  class OffscreenCanvas {
    getContext() {
      let data = new Uint8ClampedArray();
      return { drawImage: (image: Image) => void (data = image.data), getImageData: () => ({ data }) };
    }
  }
  const newPage = async () => {
    let at = 0;
    return {
      at: () => at,
      goto: async () => {},
      close: async () => {},
      /** The count is code to run; a seek passes its time, and answers with the scroll position. */
      evaluate: async (f: unknown, ms?: number) => (typeof f === "string" ? (0, eval)(f) : ms === undefined ? undefined : ((at = Math.round(ms / FRAME_MS)), 0)),
    };
  };
  const newCDPSession = async (p: { at(): number }) => ({ send: async () => ({ data: String(p.at()) }), detach: async () => {} });
  const page = {
    state: async () => ({ values: drawn[0]!.values, events: {}, units: {}, objects: Object.fromEntries(Object.entries(objects).map(([n, o]) => [n, { box: drawn[0]!.boxes[n], ...o }])) }),
    rawFrames: async () => frames,
    viewport: async () => PAINTED_VIEW,
    page: { url: () => "", context: () => ({ newPage, newCDPSession }) },
  };
  return { page: page as unknown as GatePage, globals: { Image, OffscreenCanvas } };
}
