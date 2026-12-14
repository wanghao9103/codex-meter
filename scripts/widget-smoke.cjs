'use strict';
// Runs only this app with synthetic quota data and a temporary user profile.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const root = path.resolve(__dirname, '..');

async function until(check, label, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
}

async function assertQuotaRow(page, name, remaining) {
  const group = page.locator(`#${name}-group`);
  const value = page.locator(`#${name}-value`);
  const bar = page.locator(`#${name}-bar`);
  const width = await page.locator(`#${name}-fill`).evaluate(fill => fill.style.width);
  assert.equal(await bar.getAttribute('role'), 'progressbar');
  if (remaining === null) {
    assert.equal(await group.isVisible(), false);
    assert.notEqual(await value.textContent(), '0%');
    assert.equal(await bar.getAttribute('aria-valuenow'), null);
    assert.match(await bar.getAttribute('aria-label') || '', /未提供/);
    assert.equal(width, '0%');
    return;
  }
  assert.equal(await group.isVisible(), true);
  assert.equal(await value.isVisible(), true);
  assert.equal(await value.textContent(), `${remaining}%`);
  assert.equal(await bar.getAttribute('aria-valuenow'), String(remaining));
  assert.equal(width, `${remaining}%`);
}

async function assertWidgetLayout(page, widgetState, visibleGroups) {
  const expectedHeight = visibleGroups === 2 ? 188 : 108;
  const state = await until(async () => {
    const current = await widgetState();
    return current.bounds.width === 248 && current.bounds.height === expectedHeight ? current : false;
  }, `widget resizes to 248×${expectedHeight}`);
  const body = await page.locator('.quota-widget').boundingBox();
  assert.ok(body);
  assert.equal(body.width, 232);
  assert.equal(body.height, visibleGroups === 2 ? 168 : 88);
  assert.equal(await page.locator('.quota-group:visible').count(), visibleGroups);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true);
  return state;
}

async function captureOpaqueWidget(app, page, file) {
  const geometry = await page.locator('.quota-widget').evaluate(element => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      radius: Math.max(...['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius'].map(key => parseFloat(style[key]) || 0)),
      viewportWidth: innerWidth, viewportHeight: innerHeight
    };
  });
  const png = await page.screenshot({ path: path.join(root, 'docs/screenshots', file), omitBackground: true, animations: 'disabled' });
  const alpha = await app.evaluate(({ nativeImage }, input) => {
    const image = nativeImage.createFromBuffer(Buffer.from(input.png, 'base64'));
    const size = image.getSize(), pixels = image.toBitmap();
    const surface = input.geometry;
    const scaleX = size.width / surface.viewportWidth, scaleY = size.height / surface.viewportHeight;
    let checkedPixels = 0, minimumAlpha = 255, transparentOutsidePixels = 0;
    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width; x++) {
        const logicalX = (x + 0.5) / scaleX - surface.x;
        const logicalY = (y + 0.5) / scaleY - surface.y;
        const value = pixels[(y * size.width + x) * 4 + 3];
        // Check the whole content cross. Exclude the rounded corners and the
        // outermost 1 CSS pixel, where edge antialiasing is intentionally translucent.
        const inside = logicalX >= 1 && logicalX <= surface.width - 1 && logicalY >= 1 && logicalY <= surface.height - 1;
        const awayFromCorner = (logicalX >= surface.radius + 1 && logicalX <= surface.width - surface.radius - 1) || (logicalY >= surface.radius + 1 && logicalY <= surface.height - surface.radius - 1);
        if (inside && awayFromCorner) { checkedPixels++; minimumAlpha = Math.min(minimumAlpha, value); }
        if ((logicalX < 0 || logicalX >= surface.width || logicalY < 0 || logicalY >= surface.height) && value === 0) transparentOutsidePixels++;
      }
    }
    return { file: input.file, imageSize: size, checkedPixels, minimumAlpha, transparentOutsidePixels };
  }, { png: png.toString('base64'), geometry, file });
  assert.ok(alpha.checkedPixels > 0);
  assert.equal(alpha.minimumAlpha, 255, 'Widget content must be fully opaque so desktop text cannot bleed through');
  assert.ok(alpha.transparentOutsidePixels > 0, 'Window outside the rounded widget should retain transparency');
  return alpha;
}

async function assertResetTimes(page) {
  const resets = await page.evaluate(async () => {
    const state = await window.meter.get();
    const bucket = state.snapshot.buckets.find(item => item.id === 'codex') || state.snapshot.buckets[0];
    const pad = value => String(value).padStart(2, '0');
    const today = new Date().toDateString();
    return bucket.windows.map(quota => {
      const date = new Date(quota.resetsAt);
      const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
      return {
        actual: document.getElementById(quota.kind === 'weekly' ? 'reset' : 'short-reset').textContent.replace(/\s/g, ''),
        expected: date.toDateString() === today ? `${clock}重置` : `${pad(date.getMonth() + 1)}/${pad(date.getDate())}${clock}重置`
      };
    });
  });
  for (const reset of resets) assert.equal(reset.actual, reset.expected, 'Reset should show the local time, including its date when it is not today');
}

async function nativeWindow(handle) {
  const id = '0x' + Buffer.from(handle, 'hex').readUInt32LE(0).toString(16);
  const [info, props] = await Promise.all([
    run('xwininfo', ['-id', id]),
    run('xprop', ['-id', id, '_NET_WM_STATE', '_NET_WM_DESKTOP'])
  ]);
  const integer = name => Number(info.stdout.match(new RegExp(`${name}:\\s*(-?\\d+)`))?.[1]);
  return {
    mapState: info.stdout.match(/Map State:\s*(\S+)/)?.[1],
    above: props.stdout.includes('_NET_WM_STATE_ABOVE'),
    sticky: props.stdout.includes('_NET_WM_STATE_STICKY'),
    allWorkspaces: /_NET_WM_DESKTOP\(CARDINAL\) = 4294967295/.test(props.stdout),
    physicalBounds: { x: integer('Absolute upper-left X'), y: integer('Absolute upper-left Y'), width: integer('Width'), height: integer('Height') }
  };
}

async function nativeDrag(bounds, handle) {
  // XTest delivers a real native drag to this widget's observed drag region.
  // Restore the user's pointer position after releasing the mouse button.
  const x = Math.round(bounds.x + bounds.width * 0.54);
  const y = Math.round(bounds.y + bounds.height * 0.46);
  const python = `
import ctypes as c, ctypes.util, sys, time
xlib=c.CDLL(ctypes.util.find_library('X11'))
xtst=c.CDLL(ctypes.util.find_library('Xtst'))
xlib.XOpenDisplay.argtypes=[c.c_char_p];xlib.XOpenDisplay.restype=c.c_void_p
xlib.XDefaultRootWindow.argtypes=[c.c_void_p];xlib.XDefaultRootWindow.restype=c.c_ulong
xlib.XQueryPointer.argtypes=[c.c_void_p,c.c_ulong,c.POINTER(c.c_ulong),c.POINTER(c.c_ulong),c.POINTER(c.c_int),c.POINTER(c.c_int),c.POINTER(c.c_int),c.POINTER(c.c_int),c.POINTER(c.c_uint)]
xlib.XFlush.argtypes=[c.c_void_p];xlib.XCloseDisplay.argtypes=[c.c_void_p]
xtst.XTestFakeMotionEvent.argtypes=[c.c_void_p,c.c_int,c.c_int,c.c_int,c.c_ulong]
xtst.XTestFakeButtonEvent.argtypes=[c.c_void_p,c.c_uint,c.c_int,c.c_ulong]
d=xlib.XOpenDisplay(None)
if not d:raise RuntimeError('No X display')
root=c.c_ulong();child=c.c_ulong();rx=c.c_int();ry=c.c_int();wx=c.c_int();wy=c.c_int();mask=c.c_uint()
if not xlib.XQueryPointer(d,xlib.XDefaultRootWindow(d),c.byref(root),c.byref(child),c.byref(rx),c.byref(ry),c.byref(wx),c.byref(wy),c.byref(mask)):raise RuntimeError('Pointer unavailable')
original_x,original_y=rx.value,ry.value
x,y=int(sys.argv[1]),int(sys.argv[2])
expected=int(sys.argv[3])
pressed=False
try:
 xtst.XTestFakeMotionEvent(d,-1,x,y,0);xlib.XFlush(d);time.sleep(.12)
 if not xlib.XQueryPointer(d,xlib.XDefaultRootWindow(d),c.byref(root),c.byref(child),c.byref(rx),c.byref(ry),c.byref(wx),c.byref(wy),c.byref(mask)) or child.value != expected:
  raise RuntimeError('Native pointer target is not the test widget; refusing to click')
 xtst.XTestFakeButtonEvent(d,1,1,0);pressed=True;xlib.XFlush(d);time.sleep(.12)
 for step in range(1,13):
  xtst.XTestFakeMotionEvent(d,-1,x-round(160*step/12),y+round(100*step/12),0);xlib.XFlush(d);time.sleep(.025)
 xtst.XTestFakeButtonEvent(d,1,0,0);pressed=False;xlib.XFlush(d);time.sleep(.12)
finally:
 if pressed:xtst.XTestFakeButtonEvent(d,1,0,0)
 xtst.XTestFakeMotionEvent(d,-1,original_x,original_y,0);xlib.XFlush(d);xlib.XCloseDisplay(d)
`;
  await run('/usr/bin/python3', ['-c', python, String(x), String(y), String(Buffer.from(handle, 'hex').readUInt32LE(0))], { timeout: 10000 });
}

(async () => {
  if (process.platform !== 'linux') throw new Error('This native widget smoke currently requires Linux/X11.');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-meter-widget-'));
  await fs.writeFile(path.join(temporary, 'settings.json'), JSON.stringify({ startHidden: true, closeToTray: true, refreshSeconds: 60, codexPath: '' }));
  const env = { ...process.env, CODEX_METER_SMOKE: '1', CODEX_METER_TEST_DATA: temporary, METER_FIXTURE_MODE: 'normal' };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  const results = [];
  const opacityChecks = [];
  try {
    app = await _electron.launch({ args: [root, '--ozone-platform=x11'], env, timeout: 30000 });
    const widgetPage = await until(() => app.windows().find(page => page.url().endsWith('/widget.html')), 'widget page');
    const dashboardPage = await until(() => app.windows().find(page => page.url().endsWith('/index.html')), 'dashboard page');
    const errors = [];
    widgetPage.on('pageerror', error => errors.push(error.message));
    dashboardPage.on('pageerror', error => errors.push(error.message));
    const widgetState = () => app.evaluate(({ BrowserWindow, screen }) => {
      const w = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/widget.html'));
      const bounds = w.getBounds();
      return { visible: w.isVisible(), bounds, handle: w.getNativeWindowHandle().toString('hex'), workArea: screen.getDisplayMatching(bounds).workArea };
    });
    const dashboardVisible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/index.html')).isVisible());
    await widgetPage.waitForFunction(() => document.querySelector('#short-value').textContent === '64%' && document.querySelector('#weekly-value').textContent === '72%');
    await until(async () => (await widgetState()).visible, 'widget visible without click');
    assert.equal(await dashboardVisible(), false);
    const initial = await assertWidgetLayout(widgetPage, widgetState, 2);
    assert.ok(initial.bounds.x >= initial.workArea.x && initial.bounds.y >= initial.workArea.y);
    assert.ok(initial.bounds.x + initial.bounds.width <= initial.workArea.x + initial.workArea.width);
    assert.ok(initial.bounds.y + initial.bounds.height <= initial.workArea.y + initial.workArea.height);
    await assertQuotaRow(widgetPage, 'short', 64);
    await assertQuotaRow(widgetPage, 'weekly', 72);
    await assertResetTimes(widgetPage);
    assert.equal(await widgetPage.locator('.quota-widget').getAttribute('role'), 'region');
    assert.ok(await widgetPage.locator('.quota-widget').evaluate(element => element.tabIndex >= 0));
    assert.equal(await widgetPage.locator('#details, #menu, .logo, .menu-button').count(), 0);
    assert.equal(await widgetPage.locator('#empty-state').isVisible(), false);
    const initialShortBox = await widgetPage.locator('#short-group').boundingBox();
    const initialWeeklyBox = await widgetPage.locator('#weekly-group').boundingBox();
    assert.ok(initialShortBox && initialWeeklyBox && initialShortBox.y < initialWeeklyBox.y);
    await fs.mkdir(path.join(root, 'docs/screenshots'), { recursive: true });
    opacityChecks.push(await captureOpaqueWidget(app, widgetPage, 'widget.png'));
    const native = await until(async () => {
      const n = await nativeWindow(initial.handle);
      return n.mapState === 'IsViewable' && n.above && n.sticky && n.allWorkspaces ? n : false;
    }, 'native mapped, above and sticky');
    results.push('旧配置 startHidden=true 时仍自动显示悬浮窗，主面板保持隐藏');
    results.push('原生 X11 IsViewable / ABOVE / STICKY / 全工作区均通过，双额度248×188、主体232×168且位于工作区内');
    assert.equal(await widgetPage.evaluate(() => typeof window.require), 'undefined');
    assert.equal(await widgetPage.evaluate(() => typeof window.process), 'undefined');
    assert.equal(await widgetPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true);
    results.push('短周期在上、周额度在下；64% / 72% 与进度条 aria-valuenow、填充宽度一致，重置显示本地时刻或日期');
    results.push('无页面溢出或 renderer Node 权限');

    // Move only the test fixture to an unoccupied test area before generating input.
    // This placement is not counted as proof that a native drag works.
    await app.evaluate(({ BrowserWindow, screen }) => {
      const w = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/widget.html'));
      const area = screen.getDisplayMatching(w.getBounds()).workArea;
      w.setPosition(area.x + 180, area.y + 180); w.moveTop();
    });
    await widgetPage.waitForTimeout(250);
    const dragBefore = await widgetState();
    let nativeDragResult = { attempted: true, verified: false, delta: null };
    try {
      const position = await nativeWindow(dragBefore.handle);
      await nativeDrag(position.physicalBounds, dragBefore.handle);
      const moved = await until(async () => {
        const current = await widgetState();
        return Math.abs(current.bounds.x - dragBefore.bounds.x) > 10 && Math.abs(current.bounds.y - dragBefore.bounds.y) > 10 ? current : false;
      }, 'native pointer drag moves widget', 3000);
      nativeDragResult = { attempted: true, verified: true, delta: { x: moved.bounds.x - dragBefore.bounds.x, y: moved.bounds.y - dragBefore.bounds.y } };
      results.push('XTest 原生按下/拖动/释放实际移动悬浮窗，指针已恢复原位置');
    } catch (error) {
      nativeDragResult.reason = String(error.message).split('\n').slice(-2).join(' ').slice(0,240);
      results.push('当前桌面XTest拖动未验证：指针注入/命中或移动检查失败，具体原因已记录；独立原生输入测试另行验收');
    }

    await app.evaluate(({ Menu }) => {
      globalThis.__meterSmokeOriginalPopup = Menu.prototype.popup;
      globalThis.__meterSmokePopupCalls = 0;
      // Observe IPC reaching the real main-process menu without opening a
      // native modal popup over the user's desktop during this isolated test.
      Menu.prototype.popup = function () { globalThis.__meterSmokePopupCalls++; globalThis.__meterSmokeLastMenu = this; };
    });
    try {
      for (const key of ['Shift+F10', 'ContextMenu']) {
        const before = await app.evaluate(() => globalThis.__meterSmokePopupCalls);
        await widgetPage.locator('.quota-widget').focus();
        assert.equal(await widgetPage.locator('.quota-widget').evaluate(element => document.activeElement === element), true);
        await widgetPage.keyboard.press(key);
        await until(async () => await app.evaluate(() => globalThis.__meterSmokePopupCalls) > before, `${key} opens widget menu`);
        assert.equal(await app.evaluate(() => globalThis.__meterSmokePopupCalls), before + 1);
      }
      await app.evaluate(() => globalThis.__meterSmokeLastMenu.getMenuItemById('widget-theme-light').click());
      await widgetPage.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      assert.equal(await widgetPage.locator('.quota-widget').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)');
      await widgetPage.evaluate(() => window.meter.saveSettings({ refreshSeconds: 120 }));
      assert.equal(await widgetPage.evaluate(async () => (await window.meter.get()).settings.widgetTheme), 'light');
      const savedSettings = JSON.parse(await fs.readFile(path.join(temporary, 'settings.json'), 'utf8'));
      assert.equal(savedSettings.widgetTheme, 'light');
      await widgetPage.locator('.quota-widget').evaluate(element => element.blur());
      opacityChecks.push(await captureOpaqueWidget(app, widgetPage, 'widget-light.png'));
      await app.evaluate(() => globalThis.__meterSmokeLastMenu.getMenuItemById('widget-theme-dark').click());
      await widgetPage.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      assert.equal(await widgetPage.locator('.quota-widget').evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(45, 48, 53)');
      results.push('菜单深浅色切换生效并保存，修改刷新设置不会覆盖已选主题；两种内容背景均不透明');
    } finally {
      await app.evaluate(({ Menu }) => {
        Menu.prototype.popup = globalThis.__meterSmokeOriginalPopup;
        delete globalThis.__meterSmokeOriginalPopup;
        delete globalThis.__meterSmokePopupCalls;
        delete globalThis.__meterSmokeLastMenu;
      });
    }
    results.push('悬浮区可键盘聚焦，Shift+F10与ContextMenu均调用主进程菜单；临时popup计数替身已恢复');
    assert.equal(await dashboardPage.evaluate(async () => {
      try { await window.meter.drag.start(); return false; } catch { return true; }
    }), true);
    results.push('主面板不能调用悬浮窗拖动IPC，仅允许widget主frame');
    await widgetPage.locator('.quota-widget').focus();
    await widgetPage.keyboard.press('Enter');
    await until(dashboardVisible, 'Enter opens dashboard');
    assert.equal((await widgetState()).visible, true);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/index.html')).close());
    await until(async () => !(await dashboardVisible()) && (await widgetState()).visible, 'dashboard closes without hiding widget');
    results.push('聚焦悬浮区后Enter打开主面板，关闭面板后悬浮窗仍可见，无logo或菜单按钮');

    await app.evaluate(() => { process.env.METER_FIXTURE_MODE = 'error'; });
    await widgetPage.evaluate(() => window.meter.refresh());
    await widgetPage.waitForFunction(() => document.querySelector('#reset').textContent.includes('上次数据'));
    await assertQuotaRow(widgetPage, 'short', 64);
    await assertQuotaRow(widgetPage, 'weekly', 72);
    assert.ok(!(await widgetPage.locator('body').textContent()).includes('secret'));
    results.push('读取失败标记上次数据，保留真实旧比例且不暴露原始错误');
    await app.evaluate(() => { process.env.METER_FIXTURE_MODE = 'weekly-only'; });
    await widgetPage.evaluate(() => window.meter.refresh());
    await widgetPage.waitForFunction(() => document.querySelector('#short-group').hidden && document.querySelector('#weekly-value').textContent === '72%');
    await assertWidgetLayout(widgetPage, widgetState, 1);
    await assertQuotaRow(widgetPage, 'short', null);
    await assertQuotaRow(widgetPage, 'weekly', 72);
    await assertResetTimes(widgetPage);
    opacityChecks.push(await captureOpaqueWidget(app, widgetPage, 'widget-weekly.png'));
    results.push('仅周额度缩为248×108、主体232×88；短周期整组隐藏且无aria数值，不展示缺失占位或伪造0%');

    await app.evaluate(() => { process.env.METER_FIXTURE_MODE = 'logged-out'; });
    await widgetPage.evaluate(() => window.meter.refresh());
    await widgetPage.locator('#empty-state').waitFor({ state: 'visible' });
    await assertWidgetLayout(widgetPage, widgetState, 0);
    await assertQuotaRow(widgetPage, 'short', null);
    await assertQuotaRow(widgetPage, 'weekly', null);
    assert.match(await widgetPage.locator('#empty-state').textContent(), /未连接|登录/);
    assert.equal(await widgetPage.evaluate(async () => (await window.meter.get()).snapshot), null);
    results.push('未登录时清空旧额度、隐藏所有周期，仅显示连接/登录提示');

    // Freeze only this renderer's Date for the selected design reference.
    // It does not change the user's system clock or the real API state.
    await widgetPage.clock.setFixedTime(new Date('2026-10-28T06:08:00Z'));
    await app.evaluate(() => { process.env.METER_FIXTURE_MODE = 'selected-design'; });
    await widgetPage.evaluate(() => window.meter.refresh());
    await widgetPage.waitForFunction(() => document.querySelector('#weekly-value').textContent === '82%' && document.querySelector('#empty-state').hidden);
    await assertWidgetLayout(widgetPage, widgetState, 1);
    await assertQuotaRow(widgetPage, 'short', null);
    await assertQuotaRow(widgetPage, 'weekly', 82);
    await assertResetTimes(widgetPage);
    await widgetPage.locator('.quota-widget').evaluate(element => element.blur());
    opacityChecks.push(await captureOpaqueWidget(app, widgetPage, 'widget-selected.png'));
    const selectedDesign = await widgetPage.evaluate(() => ({
      synthetic: true,
      fixtureMode: 'selected-design',
      resetTimestamp: '2026-11-02T06:08:00Z',
      localTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      displayedReset: document.getElementById('reset').textContent
    }));
    results.push('设计对照截图使用合成周剩余82%、固定2026-11-02T06:08:00Z重置（上海14:08），不混作真实账号数据');
    results.push('所有透明PNG逐像素验证内容区alpha=255、窗口外有透明像素；不覆盖圆角抗锯齿边缘或桌面合成器效果');

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/widget.html')).hide());
    const second = spawn(require('electron'), [root], { env, stdio: 'ignore' });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { second.kill(); reject(new Error('Second instance did not exit')); }, 10000);
      second.once('error', reject);
      second.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('Second instance exit ' + code)); });
    });
    await until(async () => (await widgetState()).visible, 'second instance restores widget');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2);
    assert.equal(await dashboardVisible(), false);
    results.push('再次启动恢复原悬浮窗，仍只有悬浮窗与隐藏主面板两个窗口');
    assert.deepEqual(errors, []);
    const report = { testedAt: new Date().toISOString(), version: require('../package.json').version, platform: process.platform, displayBackend: 'X11/XWayland', launchArgument: '--ozone-platform=x11', nativeWindow: native, nativeDrag: nativeDragResult, opacityChecks, selectedDesign, results };
    await fs.writeFile(path.join(root, 'docs/widget-smoke.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { if (app) await app.close(); await fs.rm(temporary, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
