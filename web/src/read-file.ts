// Reads a PDF on this device. The file never leaves it, only what was read does. Loaded when somebody chooses a file,
// because the PDF library and the text reader are big.
import { GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url';
import { extract } from '../../src/import/extract.ts';
import type { Extracted } from '../../src/import/types.ts';

GlobalWorkerOptions.workerSrc = pdfWorker;

/** Files of the text reader, which the build puts next to the page, see vite.config.ts. */
const ocr = new URL('ocr', document.baseURI).href;

export async function readFile(pdf: Uint8Array): Promise<Extracted> {
  return extract(pdf, { workerPath: `${ocr}/worker.min.js`, corePath: ocr, langPath: ocr, workerBlobURL: false });
}
