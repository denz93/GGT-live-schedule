import { readBoard } from './board.ts';
import { crop, lightestChannel, readScans } from './images.ts';
import { isMarkup, readMarkup } from './markup.ts';
import { Ocr, type OcrFiles } from './ocr.ts';
import { readLines } from './pdf-text.ts';
import { isRunbook, parseRunbook } from './runbook.ts';
import { isSeniorityList, parseSeniorityList } from './seniority.ts';
import type { Extracted } from './types.ts';

/** Recognises which of the four source files a PDF is, and reads it. Does not need the database, and runs in the browser too. */
export async function extract(pdf: Uint8Array, ocrFiles: OcrFiles): Promise<Extracted> {
  const pages = await readLines(pdf);
  if (isRunbook(pages)) return parseRunbook(pages);
  if (isSeniorityList(pages)) return parseSeniorityList(pages);
  if (pages.some((p) => p.length)) throw new Error('This PDF has text but is neither a runbook nor a seniority list.');

  const scans = await readScans(pdf);
  const ocr = await Ocr.start(ocrFiles);
  try {
    const first = lightestChannel(scans[0]!);
    // Titles are black, some on a coloured fill. They are near the top, but the whole width is needed.
    const top = await ocr.page(crop(first, 0, 0, first.width, Math.round(first.height * 0.4)));
    const lines = top.map((l) => l.map((w) => w.text).join(' '));
    if (isMarkup(lines)) return await readMarkup(scans, ocr);
    // The only other scan is the hold-down list, which is recognised by its drawn table.
    return await readBoard(scans, ocr);
  } finally {
    await ocr.stop();
  }
}

export const isScan = (data: Extracted) => data.kind === 'markup' || data.kind === 'board';
