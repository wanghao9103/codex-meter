'use strict';
const $ = id => document.getElementById(id);
const widget = document.querySelector('.quota-widget');
let state;
function quotaWindows() {
  const bucket = state?.snapshot?.buckets.find(item => item.id === 'codex') || state?.snapshot?.buckets[0];
  return bucket?.windows || [];
}
function resetText(time) {
  if (!time) return '重置时间未提供';
  if (time <= Date.now()) return '已到期 · 等待刷新';
  const date = new Date(time), today = new Date();
  const pad = value => String(value).padStart(2, '0');
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = date.toDateString() === today.toDateString();
  return `${sameDay ? clock : `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${clock}`} 重置`;
}
function period(value) {
  if (!value?.minutes) return '短期剩余';
  if (value.minutes === 1440) return '日剩余';
  const duration = value.minutes % 60 === 0 ? `${value.minutes / 60}h` : `${value.minutes}m`;
  return duration.length <= 5 ? `${duration} 剩余` : '短期剩余';
}
function render(next) {
  state = next;
  document.documentElement.dataset.theme = state.settings?.widgetTheme === 'light' ? 'light' : 'dark';
  const windows = quotaWindows();
  const weekly = windows.find(value => value.kind === 'weekly'), short = windows.find(value => value.kind !== 'weekly');
  $('short-label').textContent = period(short);
  $('short-label').title = short?.label || '服务端未提供短周期或每日额度';
  for (const [name, value] of [['short', short], ['weekly', weekly]]) {
    const group = $(`${name}-group`), bar = $(`${name}-bar`);
    group.hidden = !value;
    group.classList.toggle('warning', value?.remaining <= 20);
    $(`${name}-value`).textContent = value ? `${Math.round(value.remaining)}%` : '—';
    $(`${name}-fill`).style.width = `${value?.remaining ?? 0}%`;
    if (value) {
      bar.setAttribute('aria-valuenow', String(value.remaining));
      bar.setAttribute('aria-label', `${value.label}剩余`);
      $(`${name}-value`).title = `剩余 ${value.remaining}% · 双击查看详情`;
    } else {
      bar.removeAttribute('aria-valuenow');
      bar.setAttribute('aria-label', '服务端未提供该周期额度');
      $(`${name}-value`).title = '服务端未提供该周期额度';
    }
  }
  const empty = !weekly && !short;
  $('empty-state').hidden = !empty;
  if (empty) {
    $('empty-title').textContent = state.error ? '未连接' : state.snapshot ? '暂无可用额度' : '正在连接';
    $('empty-hint').textContent = state.error ? '右键查看详情或重试' : state.snapshot ? '右键查看详细信息' : '正在读取 Codex 额度';
  }
  document.body.classList.toggle('offline', !!state.error);
  widget.title = state.error ? `${state.error.message} · 右键查看详情` : '按住任意位置拖动 · 右键打开菜单 · 双击查看详情';
  tick();
}
function tick() {
  if (!state) return;
  const windows = quotaWindows();
  for (const [id, value] of [['reset', windows.find(item => item.kind === 'weekly')], ['short-reset', windows.find(item => item.kind !== 'weekly')]]) {
    const name = id === 'reset' ? 'weekly' : 'short';
    const pace = state.error ? null : quotaPace(value);
    const bar = $(name + '-bar');
    const marker = pace?.marker;
    $(name + '-left').textContent = pace ? '还剩 ' + pace.label : '';
    bar.classList.toggle('paced', marker != null);
    if (marker != null) bar.style.setProperty('--pace', marker + '%');
    bar.title = marker == null ? '' : '刻度表示本周期剩余时间 ' + Math.round(marker) + '%，色条超过刻度表示用量低于均匀进度';
    $(id).title = value?.resetsAt ? new Date(value.resetsAt).toLocaleString() : '';
    $(id).textContent = state.error && value ? '刷新失败 · 上次数据' : value ? resetText(value.resetsAt) : '未提供';
  }
}
widget.addEventListener('keydown', event => {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault(); window.meter.menu();
  } else if (event.key === 'Enter') {
    event.preventDefault(); window.meter.details();
  }
});
let pointerDrag = null, suppressDoubleClickUntil = 0;
function recordTravel(drag, event) {
  if (Math.hypot(event.screenX - drag.x, event.screenY - drag.y) >= 4) drag.travelled = true;
}
function finishPointerDrag(drag, cancelled) {
  if (!drag || !drag.active) return;
  drag.active = false;
  if (pointerDrag === drag) pointerDrag = null;
  cancelAnimationFrame(drag.frame);
  widget.classList.remove('dragging');
  if (drag.travelled || drag.moved) suppressDoubleClickUntil = performance.now() + 500;
  try { if (widget.hasPointerCapture(drag.pointerId)) widget.releasePointerCapture(drag.pointerId); } catch {}
  drag.started.then(result => {
    if (result.active) return window.meter.drag[cancelled ? 'cancel' : 'end'](result.session);
  }).then(result => {
    if (result?.moved) suppressDoubleClickUntil = performance.now() + 500;
  }).catch(() => {});
}
function scheduleMove(drag) {
  drag.dirty = true;
  if (!drag.active || drag.frame || drag.pending) return;
  drag.frame = requestAnimationFrame(async () => {
    drag.frame = 0; drag.pending = true; drag.dirty = false;
    try {
      const start = await drag.started;
      if (!drag.active) return;
      if (!start.active) { finishPointerDrag(drag, true); return; }
      const result = await window.meter.drag.move(start.session);
      drag.moved ||= result.moved;
      if (!result.active) finishPointerDrag(drag, true);
    } catch { finishPointerDrag(drag, true); }
    finally {
      drag.pending = false;
      if (drag.active && drag.dirty) scheduleMove(drag);
    }
  });
}
widget.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse' || !event.isPrimary || event.button !== 0) return;
  finishPointerDrag(pointerDrag, true);
  const drag = { pointerId: event.pointerId, x: event.screenX, y: event.screenY,
    active: true, travelled: false, moved: false, frame: 0, pending: false, dirty: false };
  pointerDrag = drag;
  widget.focus({ preventScroll: true });
  drag.started = window.meter.drag.start().catch(() => ({ active: false, moved: false }));
  try { widget.setPointerCapture(event.pointerId); } catch { finishPointerDrag(drag, true); return; }
  widget.classList.add('dragging');
  event.preventDefault();
});
widget.addEventListener('pointermove', event => {
  const drag = pointerDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  recordTravel(drag, event);
  if (!(event.buttons & 1)) { finishPointerDrag(drag, false); return; }
  scheduleMove(drag);
});
widget.addEventListener('pointerup', event => {
  const drag = pointerDrag;
  if (!drag || event.pointerId !== drag.pointerId || event.button !== 0) return;
  recordTravel(drag, event); finishPointerDrag(drag, false);
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  widget.addEventListener(type, event => {
    if (pointerDrag?.pointerId === event.pointerId) finishPointerDrag(pointerDrag, true);
  });
}
window.addEventListener('blur', () => finishPointerDrag(pointerDrag, true));
window.addEventListener('pagehide', () => finishPointerDrag(pointerDrag, true));
widget.addEventListener('dblclick', event => {
  if (event.button === 0 && performance.now() >= suppressDoubleClickUntil) window.meter.details();
});
window.meter.onState(render);
window.meter.get().then(render).catch(() => {
  $('empty-state').hidden = false; $('empty-title').textContent = '未连接'; $('empty-hint').textContent = '右键查看详情或重试';
});
setInterval(tick, 1000);
