// The progress bar of an upload. All data is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expected, hasPictures, learn, progress, timeLeft } from '../web/src/upload-time.ts';

test('the time left is written like 1m15s', () => {
  assert.deepEqual([75, 60, 59, 9].map(timeLeft), ['1m15s', '1m00s', '59s', '9s']);
});

test('the bar fills while the time counts down, and is never full before the answer', () => {
  assert.deepEqual(progress(0, 75_000), { full: 0, left: '1m15s' });
  assert.deepEqual(progress(37_500, 75_000), { full: 0.48, left: '38s' });
  assert.deepEqual(progress(75_000, 75_000), { full: 0.96, left: null });
  assert.deepEqual(progress(200_000, 75_000), { full: 0.96, left: null });
});

test('the expected time follows the size of the file and the uploads before', () => {
  assert.ok(expected('scan', 1_000_000, {}) > expected('scan', 500_000, {}));
  assert.equal(expected('text', 10, {}), 3000);
  const once = learn('scan', 500_000, 20_000, {});
  assert.equal(expected('scan', 1_000_000, once), 40_000);
  assert.equal(expected('scan', 500_000, learn('scan', 500_000, 40_000, once)), 30_000);
  assert.equal(once.text, undefined);
});

test('a scan is told from a file with text by its pictures', () => {
  const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
  assert.equal(hasPictures(bytes('%PDF-1.4 <</Type /XObject /Subtype /Image /Width 9>>')), true);
  assert.equal(hasPictures(bytes('%PDF-1.4 <</Subtype/Image>>')), true);
  assert.equal(hasPictures(bytes('%PDF-1.4 <</ProcSet [/PDF /ImageC] /Subtype /Type1>>')), false);
});
