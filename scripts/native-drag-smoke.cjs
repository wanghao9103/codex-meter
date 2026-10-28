'use strict';
// Native input runs only on a private, authenticated Xvfb display. No host
// desktop input, app code replacement, or programmatic movement is used as proof.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(check, label, timeout = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeout) { const value = await check(); if (value) return value; await sleep(80); }
  throw new Error(`Timed out: ${label}`);
}

const pointerPython = String.raw`
import ctypes as c, ctypes.util, json, sys, time
x=c.CDLL(ctypes.util.find_library('X11')); t=c.CDLL(ctypes.util.find_library('Xtst'))
D=c.c_void_p; W=c.c_ulong; I=c.c_int; U=c.c_uint
x.XOpenDisplay.argtypes=[c.c_char_p];x.XOpenDisplay.restype=D
x.XDefaultRootWindow.argtypes=[D];x.XDefaultRootWindow.restype=W
x.XQueryPointer.argtypes=[D,W,c.POINTER(W),c.POINTER(W),c.POINTER(I),c.POINTER(I),c.POINTER(I),c.POINTER(I),c.POINTER(U)]
x.XQueryTree.argtypes=[D,W,c.POINTER(W),c.POINTER(W),c.POINTER(c.POINTER(W)),c.POINTER(U)]
x.XTranslateCoordinates.argtypes=[D,W,W,I,I,c.POINTER(I),c.POINTER(I),c.POINTER(W)]
x.XSync.argtypes=[D,I];x.XCloseDisplay.argtypes=[D];x.XFree.argtypes=[c.c_void_p]
t.XTestFakeMotionEvent.argtypes=[D,I,I,I,c.c_ulong]
t.XTestFakeButtonEvent.argtypes=[D,U,I,c.c_ulong]
d=x.XOpenDisplay(None)
if not d:raise RuntimeError('Private X display unavailable')
root=x.XDefaultRootWindow(d);args=json.loads(sys.argv[1]);expected=args['window']
report={'operation':args['operation'],'expectedWindow':hex(expected)};pressed=None
def point(w):
 rt=W();ch=W();rx=I();ry=I();wx=I();wy=I();mask=U()
 ok=x.XQueryPointer(d,w,c.byref(rt),c.byref(ch),c.byref(rx),c.byref(ry),c.byref(wx),c.byref(wy),c.byref(mask))
 return {'ok':bool(ok),'child':ch.value,'root':[rx.value,ry.value],'local':[wx.value,wy.value],'mask':mask.value}
def origin():
 px=I();py=I();ch=W()
 if not x.XTranslateCoordinates(d,expected,root,0,0,c.byref(px),c.byref(py),c.byref(ch)):raise RuntimeError('Cannot translate widget coordinates')
 return [px.value,py.value]
def motion(px,py):
 if not t.XTestFakeMotionEvent(d,-1,px,py,0):raise RuntimeError('XTest motion request rejected')
 x.XSync(d,0)
def button(which,down):
 global pressed
 if not t.XTestFakeButtonEvent(d,which,int(down),0):raise RuntimeError('XTest button request rejected')
 pressed=which if down else None;x.XSync(d,0)
def verify_target():
 chain=[];current=expected
 for _ in range(20):
  chain.append(current)
  if current==root:break
  rt=W();parent=W();children=c.POINTER(W)();count=U()
  if not x.XQueryTree(d,current,c.byref(rt),c.byref(parent),c.byref(children),c.byref(count)):raise RuntimeError('Cannot inspect widget ancestry')
  if children:x.XFree(children)
  current=parent.value
 else:raise RuntimeError('Widget ancestry too deep')
 current=root;branch=[]
 for _ in range(20):
  branch.append(current)
  if current==expected:return branch
  child=point(current)['child']
  if child not in chain:raise RuntimeError('Pointer does not target the isolated widget; refusing button input')
  current=child
 raise RuntimeError('Pointer branch too deep')
original=point(root)
try:
 if original['mask'] & (0x1f00|1|4|8|64):raise RuntimeError('Buttons or action modifiers already held')
 sx,sy=args['target'];motion(sx,sy);time.sleep(.12)
 report['atStart']=point(root)
 if report['atStart']['root'] != [sx,sy]:raise RuntimeError('XTest request succeeded but pointer did not reach the requested coordinates')
 report['pointerBranch']=verify_target();report['originBefore']=origin()
 if args['operation']=='drag':
  dx,dy=args['delta'];button(1,True);time.sleep(.12);report['buttonDown']=point(root)
  for step in range(1,17):motion(sx+round(dx*step/16),sy+round(dy*step/16));time.sleep(.03)
  time.sleep(.12);report['whileHeld']=point(root);report['originWhileHeld']=origin()
  button(1,False);time.sleep(.2);report['buttonUp']=point(root);report['originAfterRelease']=origin()
  motion(sx+dx+45,sy+dy+25);time.sleep(.2)
  report['freeMotion']=point(root);report['originAfterFreeMotion']=origin()
 elif args['operation']=='double-click':
  for _ in range(2):verify_target();button(1,True);time.sleep(.05);button(1,False);time.sleep(.07)
  time.sleep(.2)
 elif args['operation']=='context-menu':
  button(3,True);time.sleep(.06);button(3,False);time.sleep(.2)
 else:raise RuntimeError('Unknown operation')
 report['completed']=True
except Exception as error:report['error']=str(error)
finally:
 if pressed is not None:button(pressed,False)
 motion(*original['root']);x.XCloseDisplay(d)
print(json.dumps(report))
`;

function authField(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const length = Buffer.alloc(2); length.writeUInt16BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

async function testScale(env, temporary, scaleFactor) {
  const profile = path.join(temporary, `profile-${scaleFactor}`);
  await fs.mkdir(profile);
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ startHidden: true, closeToTray: true, refreshSeconds: 600, codexPath: '' }));
  const appEnv = { ...env, CODEX_METER_SMOKE: '1', CODEX_METER_TEST_DATA: profile, METER_FIXTURE_MODE: 'weekly-only' };
  delete appEnv.ELECTRON_RUN_AS_NODE;
  let app;
  const result = { requestedScaleFactor: scaleFactor, drags: [] };
  try {
    app = await _electron.launch({ args: [root, '--ozone-platform=x11', `--force-device-scale-factor=${scaleFactor}`], env: appEnv, timeout: 30000 });
    const page = await until(() => app.windows().find(page => page.url().endsWith('/widget.html')), 'widget page');
    await page.waitForFunction(() => document.querySelector('#weekly-value').textContent === '72%');
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const state = () => app.evaluate(({ BrowserWindow, screen }) => {
      const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/widget.html'));
      return { bounds: widget.getBounds(), handle: widget.getNativeWindowHandle().toString('hex'), scaleFactor: screen.getDisplayMatching(widget.getBounds()).scaleFactor };
    });
    const detailsVisible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/index.html')).isVisible());
    await app.evaluate(({ BrowserWindow }) => {
      const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/widget.html'));
      // Initial placement, not a test assertion or simulated drag outcome.
      widget.setPosition(200, 160); widget.show(); widget.focus(); widget.moveTop();
    });
    await page.evaluate(() => {
      window.__nativeDragEvents = [];
      for (const name of ['pointerdown', 'pointermove', 'pointerup', 'gotpointercapture', 'lostpointercapture', 'dblclick', 'contextmenu']) {
        document.addEventListener(name, event => window.__nativeDragEvents.push({ type: event.type, trusted: event.isTrusted, buttons: event.buttons, target: event.target.id || event.target.className }), true);
      }
    });
    await sleep(300);
    result.initial = await state();
    assert.equal(result.initial.scaleFactor, scaleFactor);

    async function input(selector, operation, dipDelta = [45, 25]) {
      const before = await state();
      const window = Buffer.from(before.handle, 'hex').readUInt32LE(0);
      const info = (await run('xwininfo', ['-id', `0x${window.toString(16)}`], { env })).stdout;
      assert.match(info, /Map State:\s*IsViewable/);
      const number = label => Number(info.match(new RegExp(`${label}:\\s*(-?\\d+)`))?.[1]);
      const physical = { x: number('Absolute upper-left X'), y: number('Absolute upper-left Y'), width: number('Width'), height: number('Height') };
      const target = await page.locator(selector).evaluate(element => {
        const box = element.getBoundingClientRect();
        window.__nativeDragEvents = [];
        return { x: box.x + box.width / 2, y: box.y + box.height / 2, viewport: [innerWidth, innerHeight] };
      });
      const ratio = [physical.width / target.viewport[0], physical.height / target.viewport[1]];
      assert.deepEqual(ratio, [scaleFactor, scaleFactor]);
      const argumentsValue = { operation, window, target: [Math.round(physical.x + target.x * ratio[0]), Math.round(physical.y + target.y * ratio[1])], delta: dipDelta.map((value, i) => Math.round(value * ratio[i])) };
      const output = await run('/usr/bin/python3', ['-c', pointerPython, JSON.stringify(argumentsValue)], { env, timeout: 10000 });
      const native = JSON.parse(output.stdout);
      assert.ok(!native.error, native.error);
      assert.equal(native.completed, true);
      await sleep(150);
      const after = await state();
      const events = await page.evaluate(() => window.__nativeDragEvents);
      return { selector, before, physical, native, after, events };
    }

    for (const selector of ['#weekly-value', '#reset', '#weekly-bar']) {
      const drag = await input(selector, 'drag');
      const delta = { x: drag.after.bounds.x - drag.before.bounds.x, y: drag.after.bounds.y - drag.before.bounds.y };
      assert.deepEqual(delta, { x: 45, y: 25 }, `${selector} must move by the native cursor delta in DIP`);
      assert.ok(drag.native.buttonDown.mask & 256);
      assert.ok(drag.native.whileHeld.mask & 256);
      assert.equal(drag.native.buttonUp.mask & 256, 0);
      assert.equal(drag.native.freeMotion.mask & 256, 0);
      assert.deepEqual(drag.native.originWhileHeld, drag.native.originAfterRelease);
      assert.deepEqual(drag.native.originAfterRelease, drag.native.originAfterFreeMotion, 'Window must stop following after release');
      assert.ok(drag.events.some(event => event.type === 'pointerdown' && event.trusted));
      assert.ok(drag.events.some(event => event.type === 'pointerup' && event.trusted));
      assert.ok(drag.events.some(event => event.type === 'gotpointercapture' && event.trusted));
      assert.ok(drag.events.some(event => event.type === 'lostpointercapture' && event.trusted));
      assert.equal(await detailsVisible(), false, 'A drag must not open details');
      result.drags.push({ selector, deltaDip: delta, deltaPhysical: [45 * scaleFactor, 25 * scaleFactor], before: drag.before.bounds, after: drag.after.bounds, native: drag.native, trustedPointerEvents: true, pointerCapture: true, stopsAfterRelease: true });
    }

    await app.evaluate(({ Menu }) => {
      globalThis.__nativeMenuOriginal = Menu.prototype.popup;
      globalThis.__nativeMenuCalls = 0; globalThis.__nativeMenuClosed = 0;
      Menu.prototype.popup = function (options = {}) {
        globalThis.__nativeMenuCalls++; globalThis.__nativeMenuInstance = this;
        return globalThis.__nativeMenuOriginal.call(this, { ...options, callback: () => { globalThis.__nativeMenuClosed++; options.callback?.(); } });
      };
    });
    try {
      const menu = await input('#weekly-value', 'context-menu');
      await until(() => app.evaluate(() => globalThis.__nativeMenuCalls === 1), 'native right click opens real menu');
      assert.deepEqual(menu.after.bounds, menu.before.bounds, 'Right click must not move the widget');
      await app.evaluate(({ BrowserWindow }) => {
        const widget = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/widget.html'));
        globalThis.__nativeMenuInstance.closePopup(widget);
      });
      await until(() => app.evaluate(() => globalThis.__nativeMenuClosed === 1), 'real menu closes');
      result.nativeContextMenu = { opened: true, closed: true, didNotMove: true };
    } finally {
      await app.evaluate(({ Menu }) => {
        Menu.prototype.popup = globalThis.__nativeMenuOriginal;
        for (const name of ['__nativeMenuOriginal', '__nativeMenuCalls', '__nativeMenuClosed', '__nativeMenuInstance']) delete globalThis[name];
      });
    }
    await sleep(650);
    const doubleClick = await input('#weekly-value', 'double-click');
    await until(detailsVisible, 'native double click opens details');
    assert.ok(doubleClick.events.some(event => event.type === 'dblclick' && event.trusted));
    assert.deepEqual(doubleClick.after.bounds, doubleClick.before.bounds, 'Stationary double click must not move the widget');
    result.nativeDoubleClick = { detailsOpened: true, trusted: true, didNotMove: true };
    assert.deepEqual(errors, []);
    result.pageErrors = errors;
    return result;
  } finally { if (app) await app.close(); }
}

(async () => {
  if (process.platform !== 'linux') throw new Error('This native XTest smoke requires Linux and a private Xvfb binary.');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-meter-native-drag-'));
  const executable = process.env.NATIVE_DRAG_XVFB || 'Xvfb';
  const report = { testedAt: new Date().toISOString(), version: require('../package.json').version, backend: 'private authenticated Xvfb / native XTest', xvfbExecutable: executable, scales: [], finalResult: 'failed', limitations: ['Does not validate the host GNOME/Wayland compositor, its portal permissions, or Windows input. Initial setPosition is only test placement.'] };
  let server, serverError, log = '';
  try {
    let number;
    for (let candidate = 90; candidate < 200; candidate++) {
      try { await fs.access(`/tmp/.X11-unix/X${candidate}`); }
      catch (error) { if (error.code === 'ENOENT') { number = candidate; break; } throw error; }
    }
    assert.ok(number, 'No unused private display found');
    const auth = path.join(temporary, 'xauthority');
    const family = Buffer.alloc(2); family.writeUInt16BE(256);
    await fs.writeFile(auth, Buffer.concat([family, authField(os.hostname()), authField(String(number)), authField('MIT-MAGIC-COOKIE-1'), authField(crypto.randomBytes(16))]), { mode: 0o600 });
    const env = { ...process.env, DISPLAY: `:${number}`, XAUTHORITY: auth };
    report.display = env.DISPLAY;
    server = spawn(executable, [env.DISPLAY, '-screen', '0', '1600x1200x24', '-dpi', '96', '-nolisten', 'tcp', '-noreset', '-auth', auth], { stdio: ['ignore', 'pipe', 'pipe'] });
    server.on('error', error => { serverError = error; });
    server.stdout.on('data', data => { log += data; }); server.stderr.on('data', data => { log += data; });
    await until(async () => {
      if (serverError) throw new Error(`Cannot start Xvfb: ${serverError.message}. Set NATIVE_DRAG_XVFB to an available binary.`);
      if (server.exitCode !== null) throw new Error(`Private Xvfb exited: ${log}`);
      try { await run('xwininfo', ['-root'], { env, timeout: 500 }); return true; } catch { return false; }
    }, 'private Xvfb ready');
    for (const scale of [1, 2]) report.scales.push(await testScale(env, temporary, scale));
    report.finalResult = 'passed';
  } catch (error) { report.error = { message: error.message, stack: error.stack }; process.exitCode = 1; }
  finally {
    if (server && !serverError && server.exitCode === null) {
      server.kill('SIGTERM'); await new Promise(resolve => server.once('exit', resolve));
    }
    await fs.rm(temporary, { recursive: true, force: true });
    await fs.mkdir(path.join(root, 'docs'), { recursive: true });
    await fs.writeFile(path.join(root, 'docs/native-drag-smoke.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  }
})();
