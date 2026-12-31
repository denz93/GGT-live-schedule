/** How long the server needs for a file: reading a scan, reading a file with real text, and storing that one. */
export type Work = 'scan' | 'text' | 'store';

/** Milliseconds per byte that this browser saw before. The time grows with the size, for both kinds of scan alike. */
export type Speeds = Partial<Record<Work, number>>;

/** Before the first upload: a guess from a test computer, about three times slower on the server. It has not been measured there. */
const FIRST: Record<Work, number> = { scan: 0.03, text: 0.008, store: 0.012 };
/** The way to the server and back, and its start, take time for small files too. */
const LEAST = 3000;

export const expected = (work: Work, bytes: number, speeds: Speeds) => Math.max(LEAST, bytes * (speeds[work] ?? FIRST[work]));

/** After a file was read. Half of it comes from the times before, so that one slow connection does not count too much. */
export function learn(work: Work, bytes: number, took: number, speeds: Speeds): Speeds {
  const seen = took / Math.max(bytes, 1);
  const before = speeds[work];
  return { ...speeds, [work]: before === undefined ? seen : (before + seen) / 2 };
}

/** A scan consists of pictures, and the text files have none. The dictionary of a picture is always readable in a PDF. */
export const hasPictures = (pdf: ArrayBuffer) => /\/Subtype\s*\/Image\b/.test(new TextDecoder('latin1').decode(pdf));

/** How full the bar is, from 0 to 1, and the time left. The last bit stays empty until the answer is really there. */
export function progress(elapsed: number, whole: number): { full: number; left: string | null } {
  const seconds = Math.ceil((whole - elapsed) / 1000);
  return { full: Math.min(Math.max(elapsed, 0) / whole, 1) * 0.96, left: seconds > 0 ? timeLeft(seconds) : null };
}

/** `1m15s`, or `9s`. */
export const timeLeft = (seconds: number) => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`);
