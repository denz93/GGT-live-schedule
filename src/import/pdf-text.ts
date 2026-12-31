import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** A piece of text on a page. x and y are in points from the top left of the page as displayed. */
export interface TextItem {
  text: string;
  x: number;
  y: number;
  width: number;
}

export interface TextLine {
  page: number;
  y: number;
  items: TextItem[];
  /** All items joined by a single space. */
  text: string;
}

export async function openPdf(data: Uint8Array) {
  // pdf.js takes ownership of the buffer it is given, so hand it a copy.
  // The two switches make a browser give the pixels of a scan like Node does, not a picture that is ready to draw.
  return getDocument({ data: Uint8Array.from(data), verbosity: VerbosityLevel.ERRORS, isOffscreenCanvasSupported: false, isImageDecoderSupported: false }).promise;
}

/** Reads every page as lines of positioned text, top to bottom and left to right. */
export async function readLines(data: Uint8Array): Promise<TextLine[][]> {
  const doc = await openPdf(data);
  try {
    const pages: TextLine[][] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: TextItem[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]) as [number, number];
        items.push({ text: item.str.trim(), x, y, width: item.width });
      }
      pages.push(groupLines(items, number));
    }
    return pages;
  } finally {
    await doc.loadingTask.destroy();
  }
}

export function groupLines(items: TextItem[], page: number, tolerance = 3): TextLine[] {
  const lines: TextLine[] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const last = lines.at(-1);
    if (last && Math.abs(last.y - item.y) <= tolerance) last.items.push(item);
    else lines.push({ page, y: item.y, items: [item], text: '' });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items.map((i) => i.text).join(' ');
  }
  return lines;
}
