'use strict';

function normalizeWindow(value, slot) {
  if (!value || typeof value.usedPercent !== 'number' || !Number.isFinite(value.usedPercent)) return null;
  const minutes = typeof value.windowDurationMins === 'number' && value.windowDurationMins > 0 ? value.windowDurationMins : null;
  const used = Math.min(100, Math.max(0, value.usedPercent));
  const seconds = value.resetsAt;
  return {
    slot, used, remaining: 100 - used, minutes,
    resetsAt: typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 && seconds < 8640000000000 ? seconds * 1000 : null,
    kind: minutes === 10080 ? 'weekly' : minutes === 1440 ? 'daily' : 'window',
    label: minutes === 10080 ? '周额度' : minutes === 1440 ? '每日额度' : minutes === null ? '额度窗口' : minutes % 60 === 0 ? `${minutes / 60} 小时额度` : `${minutes} 分钟额度`
  };
}

function normalizeResponse(response, account, now = Date.now()) {
  const entries = response?.rateLimitsByLimitId && Object.keys(response.rateLimitsByLimitId).length
    ? Object.entries(response.rateLimitsByLimitId)
    : response?.rateLimits ? [[response.rateLimits.limitId || 'codex', response.rateLimits]] : [];
  const buckets = entries.filter(([, v]) => v && typeof v === 'object').map(([id, v]) => ({
    id, name: v.limitName || (id === 'codex' ? 'Codex' : id),
    plan: v.planType || account?.planType || null,
    windows: ['primary', 'secondary'].map(slot => normalizeWindow(v[slot], slot)).filter(Boolean),
    reached: v.rateLimitReachedType || null,
    spendControlReached: v.spendControlReached === true
  }));
  buckets.sort((a, b) => (a.id === 'codex' ? -1 : b.id === 'codex' ? 1 : a.id.localeCompare(b.id)));
  return { fetchedAt: now, plan: account?.planType || buckets[0]?.plan || null, buckets,
    ordinaryUsageAllowed: typeof response?.ordinaryUsageAllowed === 'boolean' ? response.ordinaryUsageAllowed : null };
}

function formatCountdown(reset, now = Date.now()) {
  if (!reset) return '未提供重置时间';
  const left = reset - now;
  if (left <= 0) return '已到重置时间，等待刷新';
  const total = Math.ceil(left / 60000);
  const days = Math.floor(total / 1440), hours = Math.floor(total % 1440 / 60), mins = total % 60;
  return [days ? `${days} 天` : '', hours ? `${hours} 小时` : '', mins || (!days && !hours) ? `${mins} 分钟` : ''].filter(Boolean).join(' ');
}

module.exports = { normalizeWindow, normalizeResponse, formatCountdown };
