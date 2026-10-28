'use strict';
const readline = require('node:readline');
const mode = process.env.METER_FIXTURE_MODE || 'normal';
const now = Math.floor(Date.now() / 1000);
const send = msg => {
  const data = JSON.stringify(msg) + '\n';
  if (mode === 'chunked') { process.stdout.write(data.slice(0, 8)); setTimeout(() => process.stdout.write(data.slice(8)), 5); }
  else process.stdout.write(data);
};
readline.createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line);
  if (mode === 'timeout') return;
  if (mode === 'exit') process.exit(2);
  if (msg.method === 'initialize') send({ id: msg.id, result: {} });
  if (msg.method === 'account/read') send({ id: msg.id, result: { account: mode === 'logged-out' ? null : { type: mode === 'api-key' ? 'apiKey' : 'chatgpt', email: 'private@example.invalid', planType: 'pro' } } });
  if (msg.method === 'account/rateLimits/read') {
    if (mode === 'error') return send({ id: msg.id, error: { code: -32000, message: 'Sensitive upstream error token=secret' } });
    if (mode === 'unsupported') return send({ id: msg.id, error: { code: -32601, message: 'Method not found' } });
    if (mode === 'malformed') return send({ id: msg.id, result: {} });
    const weeklyOnly = mode === 'weekly-only' || mode === 'selected-design';
    const weekly = { usedPercent: mode === 'selected-design' ? 18 : 28, windowDurationMins: 10080, resetsAt: mode === 'selected-design' ? Date.parse('2026-11-02T06:08:00Z') / 1000 : now + 352800 };
    const codex = { limitId: 'codex', planType: 'pro', primary: weeklyOnly ? weekly : { usedPercent: 36, windowDurationMins: 300, resetsAt: now + 9000 }, secondary: weeklyOnly ? null : weekly };
    send({ id: msg.id, result: { ordinaryUsageAllowed: true, rateLimits: codex, rateLimitsByLimitId: { codex, ...(mode === 'multiple' ? { review: { limitName: 'Review <script>', primary: { usedPercent: 10, windowDurationMins: 1440, resetsAt: now + 4000 } } } : {}), }, accountId: 'never-display-account-id' } });
  }
});
