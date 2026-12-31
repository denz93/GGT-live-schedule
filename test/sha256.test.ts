import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { sha256, sha256Plain } from '../web/src/sha256.ts';

test('the fingerprint is the same with and without https', async () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 100_000]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + 7) % 256);
    const known = createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha256Plain(bytes), known, `${length} bytes`);
    assert.equal(await sha256(bytes), known);
  }
});
