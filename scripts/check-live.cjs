'use strict';
const { findCodex, readQuota } = require('../src/codex.cjs');
(async () => {
  const command = await findCodex();
  const result = await readQuota(command);
  console.log(JSON.stringify({ ok: true, source: command, bucketCount: result.buckets.length, windows: result.buckets.flatMap(b => b.windows.map(w => ({ label: w.label, hasReset: w.resetsAt !== null }))), identityFieldsExposed: /email|accountId|accessToken|refreshToken/.test(JSON.stringify(result)) }, null, 2));
})().catch(error => { console.error(error.code, error.message); process.exitCode = 1; });
