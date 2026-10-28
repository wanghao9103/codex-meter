'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readQuota, findCodex } = require('../src/codex.cjs');
async function fixture(mode, options) {
  process.env.METER_FIXTURE_MODE = mode;
  try { return await readQuota(process.execPath, { args: [path.join(__dirname, 'fixture-server.cjs')], ...options }); }
  finally { delete process.env.METER_FIXTURE_MODE; }
}
test('stdio handshake reads quota and removes identity fields', async () => {
  const result = await fixture('normal');
  assert.equal(result.buckets[0].windows.length, 2);
  assert.equal(result.buckets[0].windows[0].remaining, 64);
  assert.ok(!JSON.stringify(result).includes('private@example'));
  assert.ok(!JSON.stringify(result).includes('never-display'));
});
test('handles fragmented messages', async () => {
  assert.equal((await fixture('chunked')).buckets[0].windows.length, 2);
});
for (const [mode, code] of [['logged-out', 'LOGIN_REQUIRED'], ['api-key', 'AUTH_UNSUPPORTED'], ['error', 'READ_FAILED'], ['unsupported', 'UNSUPPORTED'], ['malformed', 'INVALID_RESPONSE'], ['exit', 'PROCESS_EXIT']]) {
  test(`handles ${mode} without exposing upstream content`, async () => {
    await assert.rejects(fixture(mode), e => e.code === code && !e.message.includes('secret'));
  });
}
test('times out and terminates unresponsive process', async () => {
  await assert.rejects(fixture('timeout', { timeoutMs: 100 }), { code: 'TIMEOUT' });
});
test('abort cancels in-flight query', async () => {
  const controller = new AbortController();
  const result = fixture('timeout', { signal: controller.signal });
  setTimeout(() => controller.abort(), 40);
  await assert.rejects(result, { code: 'CANCELLED' });
});
test('missing executable returns a useful error', async () => {
  await assert.rejects(readQuota('/nonexistent/codex-meter-test'), { code: 'START_FAILED' });
  await assert.rejects(findCodex('relative/codex'), { code: 'INVALID_PATH' });
});
