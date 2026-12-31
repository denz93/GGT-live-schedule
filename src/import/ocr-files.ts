import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { OcrFiles } from './ocr.ts';

/** For reading on a computer. The language data comes from an npm package. The site has its own list in web/src/read-file.ts. */
export const localOcrFiles: OcrFiles = {
  langPath: join(dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int'), cacheMethod: 'none',
};
