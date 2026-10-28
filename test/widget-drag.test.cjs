'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWidgetDrag } = require('../src/widget-drag.cjs');

function fixture() {
  let now = 0, nextTimer = 0;
  const timers = new Map();
  const model = {
    point: { x: 150, y: 150 },
    bounds: { x: 100, y: 120, width: 248, height: 80 },
    area: { x: 0, y: 0, width: 1920, height: 1080 },
    destroyed: false, missing: false, positions: [],
  };
  const window = {
    isDestroyed: () => model.destroyed,
    getBounds: () => ({ ...model.bounds }),
    setPosition: (x, y) => {
      model.positions.push({ x, y });
      model.bounds = { ...model.bounds, x, y };
    },
  };
  const drag = createWidgetDrag({
    getWindow: () => model.missing ? null : window,
    screen: {
      getCursorScreenPoint: () => ({ ...model.point }),
      getDisplayNearestPoint: () => ({ workArea: { ...model.area }, scaleFactor: 2 }),
    },
    setTimer: (callback, delay) => {
      const handle = { id: ++nextTimer, unref() {} };
      timers.set(handle, { callback, at: now + delay });
      return handle;
    },
    clearTimer: handle => timers.delete(handle),
  });
  function advance(milliseconds) {
    now += milliseconds;
    for (const [handle, timer] of [...timers]) {
      if (timer.at <= now && timers.delete(handle)) timer.callback();
    }
  }
  return { drag, model, timers, advance };
}

test('drag starts only with a live window and ignores movement without a gesture', () => {
  const { drag, model, timers } = fixture();
  assert.equal(drag.move(1).active, false);
  assert.equal(drag.end(1).active, false);
  model.missing = true;
  assert.equal(drag.start().active, false);
  model.missing = false; model.destroyed = true;
  assert.equal(drag.start().active, false);
  assert.equal(timers.size, 0);
  assert.deepEqual(model.positions, []);
});

test('click jitter stays still, but a four DIP gesture moves without applying display scaling', () => {
  const { drag, model } = fixture();
  const start = drag.start();
  assert.equal(start.active, true);
  assert.deepEqual(model.positions, []);
  model.point = { x: 153, y: 150 };
  assert.equal(drag.move(start.session).moved, false);
  assert.deepEqual(model.positions, []);
  model.point = { x: 154, y: 150 };
  assert.equal(drag.move(start.session).moved, true);
  assert.deepEqual(model.positions, [{ x: 104, y: 120 }]);
  drag.end(start.session);
});

test('successive moves follow the original screen offset rather than accumulating window deltas', () => {
  const { drag, model } = fixture();
  const { session } = drag.start();
  model.point = { x: 190, y: 210 };
  drag.move(session);
  model.point = { x: 200, y: 220 };
  drag.move(session);
  drag.move(session);
  assert.deepEqual(model.positions, [{ x: 140, y: 180 }, { x: 150, y: 190 }]);
  drag.cancel();
});

test('release samples the final cursor position even when no final animation frame was delivered', () => {
  const { drag, model, timers } = fixture();
  const { session } = drag.start();
  model.point = { x: 250, y: 300 };
  assert.deepEqual(drag.end(session), { active: false, session, moved: true });
  assert.deepEqual(model.positions, [{ x: 200, y: 270 }]);
  assert.equal(timers.size, 0);
  model.point = { x: 800, y: 800 };
  assert.equal(drag.move(session).active, false);
  assert.equal(model.positions.length, 1);
});

test('late events from a previous session cannot move or cancel a new gesture', () => {
  const { drag, model, timers } = fixture();
  const first = drag.start();
  const second = drag.start();
  assert.notEqual(first.session, second.session);
  assert.equal(timers.size, 1);
  model.point = { x: 250, y: 250 };
  assert.equal(drag.move(first.session).active, false);
  assert.equal(drag.end(first.session).active, false);
  assert.equal(drag.cancel(first.session).active, false);
  assert.deepEqual(model.positions, []);
  assert.equal(timers.size, 1);
  assert.equal(drag.move(second.session).active, true);
  assert.deepEqual(model.positions, [{ x: 200, y: 220 }]);
  drag.cancel(second.session);
});

test('negative display coordinates remain valid and work area edges bound the full window', () => {
  const { drag, model } = fixture();
  model.area = { x: -1920, y: -100, width: 1920, height: 1080 };
  model.bounds = { x: -600, y: 60, width: 248, height: 80 };
  model.point = { x: -550, y: 80 };
  const { session } = drag.start();
  model.point = { x: -800, y: 200 };
  drag.move(session);
  assert.deepEqual(model.positions.at(-1), { x: -850, y: 180 });
  model.point = { x: -1919, y: -99 };
  drag.move(session);
  assert.deepEqual(model.positions.at(-1), { x: -1920, y: -100 });
  model.point = { x: -1, y: 979 };
  drag.move(session);
  assert.deepEqual(model.positions.at(-1), { x: -248, y: 900 });
  drag.cancel();
});

test('current window dimensions are used when a quota refresh changes widget height mid-drag', () => {
  const { drag, model } = fixture();
  const { session } = drag.start();
  model.bounds.height = 136;
  model.point = { x: 1919, y: 1079 };
  drag.move(session);
  assert.deepEqual(model.positions.at(-1), { x: 1672, y: 944 });
  drag.cancel();
});

test('a work area smaller than the widget anchors at its origin instead of producing inverted bounds', () => {
  const { drag, model } = fixture();
  model.area = { x: -200, y: -50, width: 120, height: 60 };
  const { session } = drag.start();
  model.point = { x: -100, y: -20 };
  drag.move(session);
  assert.deepEqual(model.positions.at(-1), { x: -200, y: -50 });
  drag.cancel();
});

test('cancellation is idempotent, clears the idle timer, and never samples a final movement', () => {
  const { drag, model, timers } = fixture();
  const { session } = drag.start();
  model.point = { x: 500, y: 500 };
  assert.deepEqual(drag.cancel(session), { active: false, session, moved: false });
  assert.equal(drag.cancel(session).active, false);
  assert.equal(drag.cancel().active, false);
  assert.equal(timers.size, 0);
  assert.deepEqual(model.positions, []);
});

test('destroying the window during a gesture clears state and prevents further positioning', () => {
  const { drag, model, timers } = fixture();
  const { session } = drag.start();
  model.destroyed = true;
  model.point = { x: 500, y: 500 };
  assert.equal(drag.move(session).active, false);
  assert.equal(timers.size, 0);
  model.destroyed = false;
  assert.equal(drag.move(session).active, false);
  assert.deepEqual(model.positions, []);
});

test('an idle gesture expires, while active movement renews the deadline', () => {
  const { drag, model, timers, advance } = fixture();
  const first = drag.start();
  advance(15000);
  assert.equal(timers.size, 0);
  assert.equal(drag.move(first.session).active, false);
  const second = drag.start();
  advance(14000);
  model.point = { x: 151, y: 150 };
  assert.equal(drag.move(second.session).active, true);
  advance(14000);
  assert.equal(timers.size, 1);
  advance(1000);
  assert.equal(timers.size, 0);
  assert.equal(drag.end(second.session).active, false);
  assert.deepEqual(model.positions, []);
});
