import { deflateSync, crc32 } from 'node:zlib';
import { ImageKind, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { openPdf } from './pdf-text.ts';

export interface Rgb {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface Gray {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Takes the scan out of each page. A scanned page holds one picture that covers all of it. */
export async function readScans(pdf: Uint8Array): Promise<Rgb[]> {
  const doc = await openPdf(pdf);
  try {
    const scans: Rgb[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      if (page.rotate !== 0) throw new Error(`Page ${number} is turned by ${page.rotate} degrees. Scan it upright.`);
      const ops = await page.getOperatorList();
      const names = ops.fnArray.flatMap((fn, i) => (fn === OPS.paintImageXObject ? [ops.argsArray[i][0] as string] : []));
      let best: Rgb | null = null;
      for (const name of names) {
        const store = name.startsWith('g_') ? page.commonObjs : page.objs;
        const image = await new Promise<{ width: number; height: number; kind: number; data?: Uint8Array }>((resolve) => store.get(name, resolve));
        const rgb = toRgb(image);
        if (rgb && (!best || rgb.width * rgb.height > best.width * best.height)) best = rgb;
      }
      if (!best || best.width < 1000) throw new Error(`Page ${number} is not a clear scan. Scan at 300 dpi.`);
      scans.push(best);
    }
    return scans;
  } finally {
    await doc.loadingTask.destroy();
  }
}

function toRgb(image: { width: number; height: number; kind: number; data?: Uint8Array }): Rgb | null {
  const { width, height, kind, data } = image;
  if (!data) return null;
  if (kind === ImageKind.RGB_24BPP) return { width, height, data };
  const out = new Uint8Array(width * height * 3);
  if (kind === ImageKind.RGBA_32BPP) {
    for (let i = 0, j = 0; j < out.length; i += 4, j += 3) out.set(data.subarray(i, i + 3), j);
    return { width, height, data: out };
  }
  if (kind === ImageKind.GRAYSCALE_1BPP) {
    const stride = (width + 7) >> 3;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const on = (data[y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1;
        out.fill(on ? 255 : 0, (y * width + x) * 3, (y * width + x) * 3 + 3);
      }
    }
    return { width, height, data: out };
  }
  return null;
}

/** The darkest of the three channels, so that yellow, green and orange print turns as dark as black print. */
export function darkestChannel(image: Rgb): Gray {
  const data = new Uint8Array(image.width * image.height);
  for (let i = 0, j = 0; i < data.length; i++, j += 3) {
    data[i] = Math.min(image.data[j]!, image.data[j + 1]!, image.data[j + 2]!);
  }
  return { width: image.width, height: image.height, data };
}

/** The lightest of the three channels, so that only black print stays dark and coloured fills disappear. */
export function lightestChannel(image: Rgb): Gray {
  const data = new Uint8Array(image.width * image.height);
  for (let i = 0, j = 0; i < data.length; i++, j += 3) {
    data[i] = Math.max(image.data[j]!, image.data[j + 1]!, image.data[j + 2]!);
  }
  return { width: image.width, height: image.height, data };
}

/** Straightens a slightly turned scan by the given slope (rise over run). */
export function straighten(image: Gray, slope: number): Gray {
  const { width, height } = image;
  const data = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < height; y++) {
    const dx = Math.round(-slope * (y - height / 2));
    for (let x = 0; x < width; x++) {
      const sx = x + dx;
      const sy = y + Math.round(slope * (x - width / 2));
      if (sx >= 0 && sx < width && sy >= 0 && sy < height) data[y * width + x] = image.data[sy * width + sx]!;
    }
  }
  return { width, height, data };
}

/** Finds the slope that makes the horizontal rules of a page the sharpest. */
export function findSlope(image: Gray, limit = 0.012, step = 0.0005): number {
  const { width, height, data } = image;
  const points: [number, number][] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 7) if (data[y * width + x]! < 110) points.push([x - width / 2, y]);
  }
  let best = { slope: 0, score: -1 };
  for (let i = -Math.round(limit / step); i <= Math.round(limit / step); i++) {
    const slope = i * step;
    const rows = new Float64Array(height + 100);
    for (const [x, y] of points) rows[Math.round(y - slope * x) + 50]! += 1;
    let score = 0;
    for (const n of rows) score += n * n;
    if (score > best.score || (score === best.score && Math.abs(slope) < Math.abs(best.slope))) best = { slope, score };
  }
  return best.slope;
}

export function crop(image: Gray, x0: number, y0: number, x1: number, y1: number): Gray {
  const width = x1 - x0;
  const height = y1 - y0;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) data.set(image.data.subarray((y + y0) * image.width + x0, (y + y0) * image.width + x1), y * width);
  return { width, height, data };
}

/** Stretches contrast to full black and white, and adds a white border, which helps the text reader. */
export function prepareCell(image: Gray, border = 20): Gray {
  let low = 255;
  let high = 0;
  for (const v of image.data) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  const range = Math.max(1, high - low);
  const width = image.width + 2 * border;
  const height = image.height + 2 * border;
  const data = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const v = (image.data[y * image.width + x]! - low) / range;
      // Lighten the paper and darken the ink, but keep the soft edges of the letters.
      data[(y + border) * width + x + border] = Math.round(255 * Math.min(1, Math.max(0, (v - 0.1) / 0.75)));
    }
  }
  return { width, height, data };
}

/**
 * Rows (or columns) in which at least `share` of the pixels between two limits are dark, merged into lines.
 * A pixel counts if it or a neighbour within `slack` is dark, because a scanned rule is never perfectly straight.
 */
export function findRules(image: Gray, axis: 'rows' | 'columns', from: number, to: number, share: number, dark = 130, slack = 0): { start: number; end: number }[] {
  const { width, height, data } = image;
  const length = axis === 'rows' ? height : width;
  const rules: { start: number; end: number }[] = [];
  for (let i = 0; i < length; i++) {
    let n = 0;
    for (let j = from; j < to; j++) {
      for (let k = Math.max(0, i - slack); k <= Math.min(length - 1, i + slack); k++) {
        if ((axis === 'rows' ? data[k * width + j]! : data[j * width + k]!) < dark) {
          n++;
          break;
        }
      }
    }
    if (n < share * (to - from)) continue;
    const last = rules.at(-1);
    if (last && i - last.end <= 4) last.end = i;
    else rules.push({ start: i, end: i });
  }
  return rules;
}

export function encodePng(image: Gray): Buffer {
  const { width, height, data } = image;
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const chunk = (type: string, body: Buffer) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
