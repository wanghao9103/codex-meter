'use strict';
const $ = id => document.getElementById(id);
let state, selectedBucket = '', clock;
const number = value => Number(value.toFixed(1)).toString();
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const fullDate = timestamp => new Date(timestamp).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
function countdown(reset) {
  if (!reset) return '未提供重置时间';
  if (reset <= Date.now()) return '已到重置时间，等待刷新';
  const total = Math.ceil((reset - Date.now()) / 60000), d = Math.floor(total / 1440), h = Math.floor(total % 1440 / 60), m = total % 60;
  return `${[d ? `${d} 天` : '', h ? `${h} 小时` : '', m || (!d && !h) ? `${m} 分钟` : ''].filter(Boolean).join(' ')}后重置`;
}
function card(value, missingKind) {
  const weekly = value?.kind === 'weekly' || missingKind === 'weekly';
  const node = element('article', `quota-card${weekly ? ' weekly' : ''}`);
  const top = element('div', 'card-top');
  const title = element('div', 'card-title');
  title.append(element('span', 'card-icon', weekly ? '▦' : '◷'), element('h2', '', value?.label || (weekly ? '周额度' : '短周期 / 每日额度')));
  top.append(title, element('span', 'window-tag', weekly ? 'WEEKLY' : value?.kind === 'daily' ? 'DAILY' : 'SHORT WINDOW'));
  node.append(top);
  if (!value) {
    node.append(element('div', 'empty-value', state.snapshot ? '未提供' : '等待同步'), element('p', 'empty-copy', state.snapshot ? `当前账号没有返回${weekly ? '周' : '短周期或每日'}额度。没有数据不代表已用完，也不代表无限额。` : '登录状态和额度将通过本机 Codex 自动读取。'), element('div', 'placeholder-line'));
    return node;
  }
  const numbers = element('div', 'numbers');
  numbers.append(element('span', 'amount', number(value.remaining)), element('span', 'percent', '%'), element('span', 'remaining-label', '剩余'));
  const row = element('div', 'usage-row'); row.append(element('span', '', `已使用 ${number(value.used)}%`), element('span', '', '总额度 100%'));
  const track = element('div', 'meter-track');
  track.setAttribute('role', 'progressbar'); track.setAttribute('aria-label', `${value.label}已用比例`); track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '100'); track.setAttribute('aria-valuenow', value.used);
  const fill = element('div', `meter-fill ${value.used >= 95 ? 'danger' : value.used >= 80 ? 'warn' : ''}`);
  fill.style.width = `${value.used}%`; track.append(fill);
  const reset = element('div', 'reset'); const resetText = element('div');
  const remaining = element('div', 'reset-primary', countdown(value.resetsAt));
  if (value.resetsAt) remaining.dataset.reset = value.resetsAt;
  resetText.append(remaining, element('div', 'reset-date', value.resetsAt ? `${fullDate(value.resetsAt)} · ${timeZone}` : '服务端暂未提供具体时间'));
  reset.append(element('span', 'reset-icon', '↻'), resetText);
  node.append(numbers, row, track, reset); return node;
}
function renderCards() {
  const bucket = state.snapshot?.buckets.find(b => b.id === selectedBucket) || state.snapshot?.buckets[0];
  const windows = bucket?.windows || [];
  const short = windows.filter(w => w.kind !== 'weekly'), weekly = windows.filter(w => w.kind === 'weekly');
  $('cards').replaceChildren(...(short.length ? short.map(w => card(w)) : [card(null, 'short')]), ...(weekly.length ? weekly.map(w => card(w)) : [card(null, 'weekly')]));
  $('restriction').hidden = !(state.snapshot?.ordinaryUsageAllowed === false || bucket?.reached || bucket?.spendControlReached);
}
function updateClock() {
  document.querySelectorAll('[data-reset]').forEach(node => node.textContent = countdown(Number(node.dataset.reset)));
  if (state?.snapshot) {
    const minutes = Math.floor((Date.now() - state.snapshot.fetchedAt) / 60000);
    $('updated').textContent = `最近同步 ${new Date(state.snapshot.fetchedAt).toLocaleTimeString('zh-CN', { hour12: false })}${minutes >= 1 ? ` · ${minutes} 分钟前` : ''}`;
  }
}
function render(next) {
  state = next;
  $('plan').textContent = state.snapshot?.plan || (state.error ? '未连接' : '连接中');
  $('refresh').disabled = state.refreshing;
  $('refresh-label').textContent = state.refreshing ? '同步中' : '立即刷新';
  $('refresh-icon').classList.toggle('spinning', state.refreshing);
  $('status').textContent = state.error ? (state.snapshot ? '刷新失败 · 当前为上次数据' : '尚未连接') : state.refreshing ? '正在同步 Codex' : state.snapshot ? '已连接 Codex' : '等待同步';
  $('status-dot').className = state.error ? 'bad' : state.snapshot ? 'good' : '';
  $('error').hidden = !state.error;
  $('error').textContent = state.error ? `${state.error.message}${state.snapshot ? ' 以下保留上次成功读取的数据。' : ''}` : '';
  $('interval').textContent = `每 ${state.settings.refreshSeconds} 秒刷新`;
  $('tray-description').textContent = '关闭详细面板后，桌面小胶囊继续显示额度并自动刷新。';
  $('hide').textContent = '回到悬浮窗 ↘';
  $('enable-tray').hidden = state.trayAvailable || state.platform !== 'linux';
  const buckets = state.snapshot?.buckets || [];
  if (!buckets.some(b => b.id === selectedBucket)) selectedBucket = buckets[0]?.id || '';
  $('bucket-label').hidden = buckets.length < 2;
  $('bucket').replaceChildren(...buckets.map(b => { const option = element('option', '', b.name); option.value = b.id; return option; }));
  $('bucket').value = selectedBucket;
  $('version').textContent = `Codex Meter ${state.version}`;
  renderCards(); updateClock();
}
function openSettings() {
  if (!state) return;
  $('refresh-seconds').value = state.settings.refreshSeconds;
  $('codex-path').value = state.settings.codexPath;
  $('detected-path').textContent = state.codexPath ? `当前程序：${state.codexPath}` : '当前尚未找到 Codex 程序。';
  $('settings-error').hidden = true;
  if (!$('settings-dialog').open) $('settings-dialog').showModal();
}
function fail(error) { $('error').textContent = '操作未完成，请稍后重试。'; $('error').hidden = false; }
$('timezone').textContent = `本地时区 · ${timeZone}`;
$('refresh').onclick = () => window.meter.refresh().then(render).catch(fail);
$('hide').onclick = () => window.meter.hide().catch(fail);
$('enable-tray').onclick = async () => {
  $('enable-tray').disabled = true;
  try { const result = await window.meter.enableTray(); $('tray-description').textContent = result.message; }
  catch { $('tray-description').textContent = '无法启用托盘，请在系统扩展中启用 AppIndicator。'; }
  finally { $('enable-tray').disabled = false; }
};
$('settings-open').onclick = openSettings;
$('settings-close').onclick = () => $('settings-dialog').close();
$('bucket').onchange = () => { selectedBucket = $('bucket').value; renderCards(); };
$('choose').onclick = async () => { try { const result = await window.meter.chooseCodex(); if (result) $('codex-path').value = result; } catch { $('settings-error').textContent = '无法打开文件选择器。'; $('settings-error').hidden = false; } };
$('help').onclick = () => window.meter.help().catch(fail);
$('settings-form').onsubmit = async event => {
  event.preventDefault(); $('save').disabled = true;
  try {
    render(await window.meter.saveSettings({ refreshSeconds: Number($('refresh-seconds').value), closeToTray: true, startHidden: false, codexPath: $('codex-path').value.trim() }));
    $('settings-dialog').close();
  } catch { $('settings-error').textContent = '无法保存设置，请检查配置目录权限。'; $('settings-error').hidden = false; }
  finally { $('save').disabled = false; }
};
window.meter.onState(render);
window.meter.onPage(page => { if (page === 'settings') openSettings(); });
window.meter.get().then(render).catch(fail);
function tick() { clearInterval(clock); if (!document.hidden) { updateClock(); clock = setInterval(updateClock, 1000); } }
document.addEventListener('visibilitychange', tick); tick();
