'use strict';
// Coordinates come only from Electron's native screen API, in DIP.
function createWidgetDrag({ getWindow, screen, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let gesture = null, timer = null, sequence = 0;
  const inactive = () => ({ active: false, moved: false });
  const currentWindow = () => { const win = getWindow(); return win && !win.isDestroyed() ? win : null; };
  function cancel(session) {
    if (!gesture || (session !== undefined && gesture.session !== session)) return inactive();
    const result = { active: false, session: gesture.session, moved: gesture.moved };
    gesture = null; clearTimer(timer); timer = null;
    return result;
  }
  function arm() {
    clearTimer(timer);
    timer = setTimer(() => cancel(), 15000);
    timer?.unref?.();
  }
  function start() {
    cancel();
    const win = currentWindow();
    if (!win) return inactive();
    gesture = { session: ++sequence, point: screen.getCursorScreenPoint(), bounds: win.getBounds(), moved: false };
    arm();
    return { active: true, session: gesture.session, moved: false };
  }
  function move(session) {
    if (!gesture || gesture.session !== session) return inactive();
    const win = currentWindow();
    if (!win) return cancel(session);
    const point = screen.getCursorScreenPoint();
    const dx = point.x - gesture.point.x, dy = point.y - gesture.point.y;
    arm();
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return { active: true, session, moved: false };
    gesture.moved = true;
    const bounds = win.getBounds();
    const area = screen.getDisplayNearestPoint(point).workArea;
    const x = Math.round(Math.max(area.x, Math.min(gesture.bounds.x + dx, area.x + area.width - bounds.width)));
    const y = Math.round(Math.max(area.y, Math.min(gesture.bounds.y + dy, area.y + area.height - bounds.height)));
    if (x !== bounds.x || y !== bounds.y) win.setPosition(x, y);
    return { active: true, session, moved: true };
  }
  function end(session) {
    if (!gesture || gesture.session !== session) return inactive();
    move(session); // Include a final cursor position even when the last RAF was cancelled.
    return cancel(session);
  }
  return { start, move, end, cancel };
}
module.exports = { createWidgetDrag };
