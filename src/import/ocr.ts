import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createWorker, PSM, type Worker } from 'tesseract.js';
import { encodePng, type Gray } from './images.ts';

export interface OcrWord {
  text: string;
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Reads text from pictures on this machine. Nothing is sent to an outside service. */
export class Ocr {
  readonly #worker: Worker;

  private constructor(worker: Worker) {
    this.#worker = worker;
  }

  static async start(): Promise<Ocr> {
    // The language data comes from an npm package, so that nothing is downloaded while running.
    const data = dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json'));
    const worker = await createWorker('eng', 1, { langPath: join(data, '4.0.0_best_int'), gzip: true, cacheMethod: 'none' });
    return new Ocr(worker);
  }

  /** Reads a whole page and returns its lines of words with their positions. */
  async page(image: Gray): Promise<OcrWord[][]> {
    await this.#worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: '', user_defined_dpi: '300' });
    const { data } = await this.#worker.recognize(encodePng(image), {}, { blocks: true, text: false });
    const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
    return lines.map((l) => l.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), confidence: w.confidence, ...w.bbox })));
  }

  /** Reads a picture that holds one line of text. */
  async line(image: Gray, allowed = '', mode: 'line' | 'word' = 'line'): Promise<{ text: string; confidence: number }> {
    await this.#worker.setParameters({ tessedit_pageseg_mode: mode === 'line' ? PSM.SINGLE_LINE : PSM.SINGLE_WORD, tessedit_char_whitelist: allowed, user_defined_dpi: '300' });
    const { data } = await this.#worker.recognize(encodePng(image));
    return { text: data.text.trim(), confidence: data.confidence };
  }

  async stop(): Promise<void> {
    await this.#worker.terminate();
  }
}
