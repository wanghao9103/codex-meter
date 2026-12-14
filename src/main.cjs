'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, nativeImage, powerMonitor, screen } = require('electron');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { readQuota, findCodex } = require('./codex.cjs');
const { readSettings, writeSettings } = require('./settings.cjs');
const { formatCountdown } = require('./quota.cjs');
const { createWidgetDrag } = require('./widget-drag.cjs');
const run = promisify(execFile);
const smoke = !app.isPackaged && process.env.CODEX_METER_SMOKE === '1';
if (smoke && process.env.CODEX_METER_TEST_DATA) app.setPath('userData', process.env.CODEX_METER_TEST_DATA);
app.setName('Codex Meter');
app.setAppUserModelId('io.codexmeter.desktop');
if (process.platform === 'linux') { app.setDesktopName('codex-meter.desktop'); app.commandLine.appendSwitch('class', 'codex-meter'); }
// Electron 45 selects Ozone before loading this file. A late appendSwitch does
// not migrate an existing Wayland process, so restart once with an explicit flag.
if (process.platform === 'linux' && process.env.DISPLAY && app.commandLine.getSwitchValue('ozone-platform') !== 'x11') {
  app.relaunch({ args: [...process.argv.slice(1).filter(arg => !arg.startsWith('--ozone-platform=')), '--ozone-platform=x11'] });
  app.exit(0);
  return;
}
let window, widget, tray, quitting = false, timer, aborter, flight;
const widgetDrag = createWidgetDrag({ getWindow: () => widget, screen });
let settingsFile, settings;
let settingsWrite = Promise.resolve();
let state = { snapshot: null, error: null, refreshing: false, lastAttempt: null, codexPath: null, trayAvailable: false };
const asset = name => path.join(__dirname, '../assets', name);
const publicState = () => ({ ...state, settings, platform: process.platform, version: app.getVersion() });
function persistSettings(patch) {
  const operation = settingsWrite.then(async () => {
    settings = await writeSettings(settingsFile, { ...settings, ...patch });
    return settings;
  });
  settingsWrite = operation.catch(() => {});
  return operation;
}
async function setWidgetTheme(widgetTheme) {
  try { await persistSettings({ widgetTheme }); emit(); }
  catch { dialog.showErrorBox('Codex Meter', '无法保存显示模式，请检查配置目录权限。'); }
}
function themeMenu() {
  return { label: '显示模式', submenu: [
    { id: 'widget-theme-dark', label: '深色', type: 'radio', checked: settings.widgetTheme !== 'light', click: () => setWidgetTheme('dark') },
    { id: 'widget-theme-light', label: '浅色', type: 'radio', checked: settings.widgetTheme === 'light', click: () => setWidgetTheme('light') }
  ] };
}

async function hasTrayHost() {
  if (process.platform !== 'linux') return true;
  try {
    const { stdout } = await run('gdbus', ['call', '--session', '--dest', 'org.kde.StatusNotifierWatcher', '--object-path', '/StatusNotifierWatcher', '--method', 'org.freedesktop.DBus.Properties.Get', 'org.kde.StatusNotifierWatcher', 'IsStatusNotifierHostRegistered'], { timeout: 2000 });
    return /\btrue\b/.test(stdout);
  } catch { return false; }
}
async function synchronizeTray() {
  const hostAvailable = await hasTrayHost();
  if (quitting) return false;
  // Creating a Linux Tray without a host can permanently select GTK fallback.
  // Wait for a real host before creating the first native tray icon.
  if (hostAvailable && (!tray || tray.isDestroyed())) {
    try {
      tray = new Tray(asset(process.platform === 'win32' ? 'icon.ico' : 'tray-green.png'));
      tray.on('click', () => showWindow()); tray.on('double-click', () => showWindow());
      updateTray();
    } catch { tray = null; }
  }
  state.trayAvailable = hostAvailable && !!tray && !tray.isDestroyed();
  return state.trayAvailable;
}
function showDetails(page) {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show(); window.focus();
  if (page) window.webContents.send('meter:page', page);
}
function placeWidget() {
  widgetDrag.cancel();
  if (!widget || widget.isDestroyed()) return;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const [width, height] = widget.getSize();
  widget.setPosition(Math.max(area.x, area.x + area.width - width - 24), area.y + Math.min(24, Math.max(0, area.height - height)));
}
function showWindow(page) {
  if (page === 'settings' || page === 'details') { showDetails(page); return; }
  if (!widget || widget.isDestroyed()) return;
  if (widget.isMinimized()) widget.restore();
  widget.showInactive();
  keepWidgetVisible();
}
function keepWidgetVisible() {
  if (!widget || widget.isDestroyed() || quitting) return;
  widget.setAlwaysOnTop(true, 'floating');
  if (process.platform !== 'win32') widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  widget.moveTop();
}
function fitWidgetToQuota() {
  if (!widget || widget.isDestroyed()) return;
  const bucket = state.snapshot?.buckets.find(item => item.id === 'codex') || state.snapshot?.buckets[0];
  const windows = bucket?.windows || [];
  const count = Number(windows.some(item => item.kind === 'weekly')) + Number(windows.some(item => item.kind !== 'weekly'));
  const height = count > 1 ? 188 : 108;
  const bounds = widget.getBounds();
  if (bounds.width === 248 && bounds.height === height) return;
  const area = screen.getDisplayMatching(bounds).workArea;
  widget.setBounds({ x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - 248)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)), width: 248, height });
}
async function hideWindow() {
  await synchronizeTray();
  if (!window || window.isDestroyed() || quitting) return;
  window.hide();
  showWindow();
  emit();
}
function widgetMenu() {
  widgetDrag.cancel();
  Menu.buildFromTemplate([
    { label: '查看详细额度', click: () => showDetails() },
    { label: '立即刷新', enabled: !state.refreshing, click: () => refresh() },
    { label: '设置', click: () => showDetails('settings') },
    themeMenu(),
    { type: 'separator' },
    { label: '回到屏幕右上角', click: () => { placeWidget(); showWindow(); } },
    { label: '退出', click: () => app.quit() }
  ]).popup({ window: widget });
}
function updateTray() {
  if (!tray || tray.isDestroyed()) return;
  const windows = state.snapshot?.buckets[0]?.windows || [];
  const max = Math.max(0, ...windows.map(w => w.used));
  const color = state.error || !state.snapshot ? 'gray' : max >= 95 ? 'red' : max >= 80 ? 'amber' : 'green';
  tray.setImage(nativeImage.createFromPath(asset(`tray-${color}.png`)));
  const lines = windows.map(w => `${w.label}剩余 ${Number(w.remaining.toFixed(1))}%`);
  const status = state.error ? '刷新失败 · 上次数据' : state.refreshing ? '正在刷新' : '已同步';
  tray.setToolTip(['Codex Meter', status, ...lines].join('\n'));
  const template = [
    { label: '打开 Codex Meter', click: () => showWindow() },
    { label: '查看详细额度', click: () => showDetails() },
    { type: 'separator' },
    { label: status, enabled: false },
    ...windows.flatMap(w => [
      { label: `${w.label}：剩余 ${Number(w.remaining.toFixed(1))}%`, enabled: false },
      { label: w.resetsAt ? `重置：${new Date(w.resetsAt).toLocaleString('zh-CN', { hour12: false })}（${formatCountdown(w.resetsAt)}）` : '重置时间未提供', enabled: false }
    ]),
    ...(windows.length ? [] : [{ label: '等待额度数据', enabled: false }]),
    { type: 'separator' },
    { label: '立即刷新', enabled: !state.refreshing, click: () => refresh() },
    { label: '设置', click: () => showWindow('settings') },
    themeMenu(),
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}
function emit() {
  fitWidgetToQuota();
  if (window && !window.isDestroyed()) window.webContents.send('meter:state', publicState());
  if (widget && !widget.isDestroyed()) widget.webContents.send('meter:state', publicState());
  updateTray();
}
function schedule() {
  clearTimeout(timer);
  if (!quitting) timer = setTimeout(() => refresh(), settings.refreshSeconds * 1000);
}
function refresh() {
  if (flight || quitting) return flight;
  clearTimeout(timer);
  aborter = new AbortController();
  state.refreshing = true; state.lastAttempt = Date.now(); emit();
  flight = (async () => {
    try {
      await synchronizeTray();
      const command = smoke ? process.execPath : await findCodex(settings.codexPath);
      state.codexPath = smoke ? '隔离测试数据' : command;
      const options = { signal: aborter.signal };
      if (smoke) { options.args = [path.join(__dirname, '../test/fixture-server.cjs'), '--meter-fixture']; }
      const snapshot = await readQuota(command, options);
      state.snapshot = snapshot; state.error = null;
    } catch (error) {
      if (['LOGIN_REQUIRED', 'AUTH_UNSUPPORTED'].includes(error.code)) state.snapshot = null;
      if (error.code !== 'CANCELLED') state.error = { code: error.code || 'UNKNOWN', message: error.code ? error.message : '无法读取额度，请稍后重试。' };
    } finally {
      state.refreshing = false; flight = null; emit(); schedule();
    }
  })();
  return flight;
}
function registerIPC() {
  const handle = (name, fn, widgetOnly = false) => ipcMain.handle(name, (event, ...args) => {
    const sender = [window, widget].find(w => w && !w.isDestroyed() && event.sender === w.webContents);
    if (!sender || event.senderFrame !== sender.webContents.mainFrame || (widgetOnly && sender !== widget)) throw new Error('Untrusted sender');
    return fn(...args);
  });
  handle('meter:get', publicState);
  handle('meter:refresh', async () => { await refresh(); return publicState(); });
  handle('meter:hide', hideWindow);
  handle('meter:details', () => showDetails());
  handle('meter:menu', widgetMenu);
  handle('meter:drag', (action, session) => {
    if (action === 'start') return widgetDrag.start();
    if (!Number.isSafeInteger(session) || session < 1) return { active: false, moved: false };
    if (action === 'move') return widgetDrag.move(session);
    if (action === 'end') return widgetDrag.end(session);
    if (action === 'cancel') return widgetDrag.cancel(session);
    return { active: false, moved: false };
  }, true);
  handle('meter:settings', async value => {
    const previousPath = settings.codexPath;
    await persistSettings(value);
    aborter?.abort();
    if (flight) await flight;
    if (settings.codexPath !== previousPath) { state.snapshot = null; state.codexPath = null; state.error = null; }
    emit(); refresh(); return publicState();
  });
  handle('meter:choose', async () => {
    const result = await dialog.showOpenDialog(window, { title: '选择 Codex 原生程序', properties: ['openFile'], ...(process.platform === 'win32' ? { filters: [{ name: 'Codex 程序', extensions: ['exe'] }] } : {}) });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('meter:help', () => shell.openExternal('https://learn.chatgpt.com/docs/cli'));
  handle('meter:enable-tray', async () => {
    if (process.platform !== 'linux') return { ok: false, message: '此操作仅适用于 Ubuntu GNOME。' };
    try {
      await run('gnome-extensions', ['enable', 'ubuntu-appindicators@ubuntu.com'], { timeout: 5000 });
      for (let attempt = 0; attempt < 5; attempt++) {
        await synchronizeTray();
        if (state.trayAvailable) break;
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      emit();
      return { ok: state.trayAvailable, message: state.trayAvailable ? 'Ubuntu 系统托盘已启用。' : '托盘尚未就绪；请检查 GNOME 扩展是否兼容当前桌面。' };
    } catch { return { ok: false, message: '未能启用 Ubuntu 托盘扩展。请安装或启用 GNOME AppIndicator 扩展后重试。' }; }
  });
}
async function start() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  settings = await readSettings(settingsFile);
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({ width: 1000, height: 820, minWidth: 720, minHeight: 600, show: false, backgroundColor: '#f6f8f7', title: 'Codex Meter', icon: asset('icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    hideWindow();
  });
  widget = new BrowserWindow({ width: 248, height: 108, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    title: 'Codex Meter · 悬浮额度', icon: asset('icon.png'), resizable: false, minimizable: false, maximizable: false,
    fullscreenable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  widget.setAlwaysOnTop(true, 'floating');
  if (process.platform !== 'win32') widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  widget.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  widget.webContents.on('will-navigate', event => event.preventDefault());
  widget.on('close', event => { if (!quitting) { event.preventDefault(); showWindow(); } });
  widget.webContents.on('context-menu', widgetMenu);
  widget.on('blur', () => widgetDrag.cancel());
  widget.on('hide', () => widgetDrag.cancel());
  widget.on('closed', () => widgetDrag.cancel());
  widget.webContents.on('render-process-gone', () => widgetDrag.cancel());
  widget.on('show', () => { setTimeout(keepWidgetVisible, 150); });
  placeWidget();
  screen.on('display-removed', placeWidget);
  screen.on('display-metrics-changed', placeWidget);
  await synchronizeTray();
  registerIPC(); updateTray();
  await Promise.all([window.loadFile(path.join(__dirname, 'index.html')), widget.loadFile(path.join(__dirname, 'widget.html'))]);
  showWindow();
  refresh();
  powerMonitor.on('resume', () => refresh());
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showWindow());
  app.on('activate', () => showWindow());
  app.on('before-quit', () => { quitting = true; widgetDrag.cancel(); clearTimeout(timer); aborter?.abort(); tray?.destroy(); });
  app.on('window-all-closed', () => { if (quitting) app.quit(); });
  app.whenReady().then(start).catch(() => { dialog.showErrorBox('Codex Meter', '程序启动失败，请检查安装文件和配置目录权限。'); app.quit(); });
}
