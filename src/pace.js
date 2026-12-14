'use strict';
function quotaPace(value, now = Date.now()) {
  const left = value?.resetsAt - now;
  if (!(left > 0)) return null;
  const mins = Math.floor(left / 60000);
  const hours = Math.floor(mins / 60);
  const label = hours >= 24 ? Math.floor(hours / 24) + '天' + hours % 24 + '小时'
    : hours ? hours + '小时' + mins % 60 + '分' : mins ? mins + '分钟' : '不足1分钟';
  const percent = left / (value.minutes * 60000) * 100;
  return { label, marker: percent > 0 && percent <= 100 ? percent : null };
}
if (typeof module !== 'undefined') module.exports = quotaPace;
