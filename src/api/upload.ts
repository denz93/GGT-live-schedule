import { createHash } from 'node:crypto';
import type { ClientBase } from 'pg';
import { extract, isScan } from '../import/extract.ts';
import type { Extracted, Markup } from '../import/types.ts';
import { store } from './admin.ts';
import { requireCoordinator } from './auth.ts';
import { ApiError, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import type { ReviewIssue } from './types.ts';

/** Netlify accepts about 4.5 MB of file per request. */
const MAX_BYTES = 4_400_000;

/**
 * Reads a PDF and answers what is in it. Nothing is stored, and the PDF is never kept.
 * A scan comes back in full, to be corrected and sent to `confirmScan`. A runbook or seniority list has real text and
 * needs no correction: it comes back as a summary, and is stored when the same file is sent with `?confirm=1`.
 */
export const upload: Handler = async (request, url) => {
  requireCoordinator(request);
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) throw new ApiError(413, 'This file is too big. The limit is 4.4 MB.');
  const pdf = new Uint8Array(await request.arrayBuffer());
  if (pdf.length > MAX_BYTES) throw new ApiError(413, 'This file is too big. The limit is 4.4 MB.');
  if (!Buffer.from(pdf.subarray(0, 1024)).includes('%PDF-')) throw new ApiError(415, 'This is not a PDF file.');
  const sha256 = createHash('sha256').update(pdf).digest('hex');

  let data: Extracted;
  try {
    data = await extract(pdf);
  } catch (error) {
    // An error code means that the server is broken. Otherwise the readers explain what is wrong with the file.
    if (!(error instanceof Error) || 'code' in error) throw error;
    throw new ApiError(422, error.message);
  }
  if (isScan(data)) {
    const extra = data.kind === 'markup' ? await compareWithBook(data) : [];
    return { sha256, data: { ...data, issues: [...data.issues, ...extra] } };
  }
  const errors = data.issues.filter((i) => i.severity === 'error');
  if (url.searchParams.get('confirm') === '1' && !errors.length) return withDb((db) => store(db, data, sha256));
  return { sha256, summary: summary(data), issues: data.issues };
};

function summary(data: Extracted) {
  if (data.kind === 'runbook') return { kind: data.kind, day: data.effectiveDate, text: `${data.runDays.length} runs by day type, ${data.holidays.length} holidays` };
  if (data.kind === 'seniority') return { kind: data.kind, day: data.effectiveDate, text: `${data.entries.length} drivers` };
  throw new Error('Scans have no summary');
}

/** Open runs that the book does not have, or has with other times. Both can be right, so a person looks at them. */
async function compareWithBook(markup: Markup): Promise<ReviewIssue[]> {
  const book = await withDb((db: ClientBase) => db.query<{ run_no: number; start_min: number; end_min: number; start_division: number; end_division: number }>(
    `SELECT r.run_no, r.start_min, r.end_min, r.start_division, r.end_division
     FROM service_on($1) s JOIN run_day r ON r.signup_id = s.signup_id AND r.day_type = s.day_type`, [markup.serviceDate]));
  if (!book.rowCount) return [{ severity: 'review', where: 'mark-up', message: 'No runbook covers this day, so the open runs could not be compared' }];
  const byRun = new Map(book.rows.map((r) => [r.run_no, r]));
  return markup.openRuns.flatMap((o): ReviewIssue[] => {
    const r = byRun.get(o.run);
    const where = `run ${o.run}`;
    if (!r) return [{ severity: 'review', where, message: 'Not in the runbook for this day' }];
    const same = r.start_min === o.start && r.end_min === o.end && r.start_division === o.fromDivision && r.end_division === o.toDivision;
    return same ? [] : [{ severity: 'review', where, message: 'Times or divisions differ from the runbook' }];
  });
}
