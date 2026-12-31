import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { connect, migrate } from './db.ts';
import { extract, isScan } from './extract.ts';
import { loadExtracted } from './load.ts';
import { localOcrFiles } from './ocr-files.ts';
import type { Extracted } from './types.ts';

const HELP = `Usage: npm run import -- <command>

  check <pdf>...              read the files and list problems; changes nothing
  extract <pdf> <out.json>    save what was read, to correct it by hand (keep it in out/, never commit it)
  migrate                     create or update the tables
  load <pdf>...               read and store the files; scans are stored as drafts
  load --data <json> <pdf>    store the corrected data for that PDF
  drafts                      list the imports waiting to be confirmed, with what to check
  confirm <id>                make a draft visible
  discard <id>                delete a draft
  names                       list suggested matches between printed names and drivers
  names --confirm <key>       accept one suggestion, or --confirm all

All but check and extract need DATABASE_URL.`;

interface SavedFile { sha256: string; data: Extracted }

const hash = (pdf: Uint8Array) => createHash('sha256').update(pdf).digest('hex');

function summary(data: Extracted): string {
  switch (data.kind) {
    case 'runbook': return `runbook ${data.bookCode}, effective ${data.effectiveDate}: ${data.runDays.length} runs by day type, ${data.rosters.length} rosters`;
    case 'seniority': return `seniority list, effective ${data.effectiveDate}: ${data.entries.length} drivers`;
    case 'markup': return `mark-up for ${data.serviceDate}: ${data.showUps.length} drivers, ${data.openRuns.length} open runs`;
    case 'board': return `hold-down list of ${data.listDate}: ${data.entries.length} rows`;
  }
}

function report(file: string, data: Extracted): boolean {
  console.log(`${file}\n  ${summary(data)}`);
  for (const issue of data.issues) console.log(`  ${issue.severity === 'error' ? 'ERROR' : 'check'}  ${issue.where}: ${issue.message}`);
  return !data.issues.some((i) => i.severity === 'error');
}

async function withDb<T>(work: (db: Awaited<ReturnType<typeof connect>>) => Promise<T>): Promise<T> {
  const db = await connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
}

async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { data: { type: 'string' }, confirm: { type: 'string' } } });
  const [command, ...args] = positionals;

  if (command === 'check' && args.length) {
    let ok = true;
    for (const file of args) ok = report(file, await extract(await readFile(file), localOcrFiles)) && ok;
    return ok ? 0 : 1;
  }
  if (command === 'extract' && args.length === 2) {
    const [file, out] = args as [string, string];
    const pdf = await readFile(file);
    const data = await extract(pdf, localOcrFiles);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, `${JSON.stringify({ sha256: hash(pdf), data } satisfies SavedFile, null, 2)}\n`);
    report(file, data);
    return 0;
  }
  if (command === 'migrate' && !args.length) {
    const applied = await withDb(migrate);
    console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Already up to date');
    return 0;
  }
  if (command === 'load' && args.length && (values.data === undefined || args.length === 1)) {
    return withDb(async (db) => {
      for (const file of args) {
        const pdf = await readFile(file);
        let data: Extracted;
        if (values.data === undefined) data = await extract(pdf, localOcrFiles);
        else {
          const saved = JSON.parse(await readFile(values.data, 'utf8')) as SavedFile;
          if (saved.sha256 !== hash(pdf)) throw new Error(`${values.data} was made from another PDF.`);
          // A person has gone through the file, so what the reader was unsure about is settled.
          data = { ...saved.data, issues: [] };
        }
        report(file, data);
        const result = await loadExtracted(db, data, hash(pdf), { confirm: !isScan(data) });
        console.log(!result.created ? `  already loaded as ${result.sourceFileId}, nothing changed`
          : `  loaded as ${result.sourceFileId}${result.confirmed ? '' : ' (draft: compare it with the scan, then confirm it)'}`);
        for (const name of result.unmatchedNames) console.log(`  check  no driver on the seniority list fits: ${name}`);
      }
      return 0;
    });
  }
  if (command === 'drafts' && !args.length) {
    await withDb(async (db) => {
      const drafts = await db.query(`SELECT id, kind, effective_date::text AS day,
        (SELECT array_agg(location || ': ' || message ORDER BY seq) FROM import_issue i WHERE i.source_file_id = f.id) AS issues
        FROM source_file f WHERE confirmed_at IS NULL ORDER BY id`);
      if (!drafts.rowCount) console.log('No drafts');
      for (const d of drafts.rows) console.log([`${d.id}  ${d.kind}  ${d.day}`, ...(d.issues ?? []).map((i: string) => `  check  ${i}`)].join('\n'));
    });
    return 0;
  }
  if ((command === 'confirm' || command === 'discard') && args.length === 1 && /^\d+$/.test(args[0]!)) {
    return withDb(async (db) => {
      const sql = command === 'confirm'
        ? 'UPDATE source_file SET confirmed_at = now() WHERE id = $1 AND confirmed_at IS NULL RETURNING kind, effective_date::text AS day'
        : 'DELETE FROM source_file WHERE id = $1 AND confirmed_at IS NULL RETURNING kind, effective_date::text AS day';
      const row = (await db.query(sql, args)).rows[0];
      console.log(row ? `${command === 'confirm' ? 'Confirmed' : 'Discarded'} ${row.kind} ${row.day}` : `No draft ${args[0]}`);
      return row ? 0 : 1;
    });
  }
  if (command === 'names' && !args.length) {
    await withDb(async (db) => {
      if (values.confirm !== undefined) {
        const done = await db.query('UPDATE driver_alias SET confirmed = true WHERE NOT confirmed AND ($1 = $2 OR name_key = $1)', [values.confirm, 'all']);
        console.log(`Confirmed ${done.rowCount}`);
      }
      const rows = await db.query('SELECT a.name_key, a.printed_name, d.name FROM driver_alias a JOIN driver d ON d.id = a.driver_id WHERE NOT a.confirmed ORDER BY 1');
      for (const r of rows.rows) console.log(`${r.name_key}\n  printed: ${r.printed_name}\n  driver:  ${r.name}`);
      if (!rows.rowCount) console.log('No suggestions waiting');
    });
    return 0;
  }
  console.log(HELP);
  return command === undefined || command === 'help' ? 0 : 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
