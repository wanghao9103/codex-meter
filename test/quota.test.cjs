'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeResponse, normalizeWindow, formatCountdown } = require('../src/quota.cjs');
test('weekly-only primary is classified by actual duration, not by slot', () => {
  const result = normalizeResponse({ rateLimits: { primary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: 1793599697 }, secondary: null } }, { planType: 'pro', email: 'secret' }, 123);
  assert.equal(result.buckets[0].windows[0].kind, 'weekly');
  assert.equal(result.buckets[0].windows[0].remaining, 93);
  assert.equal(result.buckets[0].windows[0].resetsAt, 1793599697000);
  assert.equal(result.buckets[0].windows.length, 1);
  assert.ok(!JSON.stringify(result).includes('secret'));
});
test('daily, five-hour and absent windows stay distinct', () => {
  assert.equal(normalizeWindow({ usedPercent: 0, windowDurationMins: 1440 }, 'primary').kind, 'daily');
  assert.equal(normalizeWindow({ usedPercent: 0, windowDurationMins: 300 }, 'primary').label, '5 小时额度');
  assert.equal(normalizeWindow(null), null);
  assert.equal(normalizeWindow({ usedPercent: null }), null);
  assert.equal(normalizeWindow({ usedPercent: NaN }), null);
  assert.equal(normalizeWindow({ usedPercent: 130 }).remaining, 0);
  assert.equal(normalizeWindow({ usedPercent: -5 }).remaining, 100);
});
test('multi-bucket response prefers Codex without merging unrelated limits', () => {
  const result = normalizeResponse({ rateLimitsByLimitId: { review: { primary: { usedPercent: 80 } }, codex: { primary: { usedPercent: 30 } } }, ordinaryUsageAllowed: false }, null);
  assert.deepEqual(result.buckets.map(b => b.id), ['codex', 'review']);
  assert.equal(result.buckets[0].windows[0].used, 30);
  assert.equal(result.ordinaryUsageAllowed, false);
});
test('expired reset does not invent refreshed quota', () => {
  assert.equal(formatCountdown(1000, 1001), '已到重置时间，等待刷新');
  assert.equal(formatCountdown(null, 1001), '未提供重置时间');
  assert.equal(formatCountdown(60001, 1000), '1 分钟');
  assert.equal(formatCountdown(90000000, 0), '1 天 1 小时');
});
