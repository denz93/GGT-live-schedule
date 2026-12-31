import { createWorker, PSM, type ImageLike, type Worker, type WorkerOptions } from 'tesseract.js';
import { encodePgm, type Gray } from './images.ts';

export interface OcrWord {
  text: string;
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where the text reader finds its program and language data. They are ours, so nothing comes from another site. */
export type OcrFiles = Partial<Pick<WorkerOptions, 'langPath' | 'cacheMethod' | 'workerPath' | 'corePath' | 'workerBlobURL'>>;

/** Reads text from pictures on this machine. Nothing is sent to an outside service. */
export class Ocr {
  readonly #worker: Worker;

  private constructor(worker: Worker) {
    this.#worker = worker;
  }

  static async start(files: OcrFiles): Promise<Ocr> {
    return new Ocr(await createWorker('eng', 1, { gzip: true, ...files }));
  }

  /** Reads a whole page and returns its lines of words with their positions. */
  async page(image: Gray): Promise<OcrWord[][]> {
    await this.#worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: '', user_defined_dpi: '300' });
    const { data } = await this.#worker.recognize(encodePgm(image) as unknown as ImageLike, {}, { blocks: true, text: false });
    const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
    return lines.map((l) => l.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text.trim(), confidence: w.confidence, ...w.bbox })));
  }

  /** Reads a picture that holds one line of text. */
  async line(image: Gray, allowed = '', mode: 'line' | 'word' = 'line'): Promise<{ text: string; confidence: number }> {
    await this.#worker.setParameters({ tessedit_pageseg_mode: mode === 'line' ? PSM.SINGLE_LINE : PSM.SINGLE_WORD, tessedit_char_whitelist: allowed, user_defined_dpi: '300' });
    const { data } = await this.#worker.recognize(encodePgm(image) as unknown as ImageLike);
    return { text: data.text.trim(), confidence: data.confidence };
  }

  async stop(): Promise<void> {
    await this.#worker.terminate();
  }
}
