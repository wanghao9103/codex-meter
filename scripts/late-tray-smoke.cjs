'use strict';
// Run on an isolated bus: dbus-run-session -- node scripts/late-tray-smoke.cjs
const { _electron } = require('playwright');
const { spawn, execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
async function until(check) {
  for (let i = 0; i < 30; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('Window state did not settle');
}
(async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'meter-late-tray-'));
  let app, host;
  try {
    const env = { ...process.env, CODEX_METER_SMOKE: '1', CODEX_METER_TEST_DATA: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({ args: [root, '--ozone-platform=x11'], env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => document.querySelector('#status').textContent === '已连接 Codex');
    assert.equal((await page.evaluate(() => window.meter.get())).trayAvailable, false);
    await page.waitForTimeout(300);
    await page.evaluate(() => window.meter.hide());
    await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()));
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), true);
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.restore(); w.show(); });
    host = spawn('/usr/bin/python3', [path.join(__dirname, 'tray-host.py'), 'host']);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Tray host startup timeout')), 10000);
      host.on('error', reject);
      host.stdout.on('data', data => { if (data.toString().includes('READY')) { clearTimeout(timer); resolve(); } });
    });
    await page.evaluate(() => window.meter.hide());
    assert.equal((await page.evaluate(() => window.meter.get())).trayAvailable, true);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
    let probe;
    for (let attempt = 0; attempt < 15; attempt++) {
      try { probe = JSON.parse((await run('/usr/bin/python3', [path.join(__dirname, 'tray-host.py'), 'restore'])).stdout); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 200)); }
    }
    assert.equal(probe?.singleTray, true);
    assert.equal(probe?.menuQuotaAndReset, true);
    await page.waitForTimeout(200);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
    const result = { version: require('../package.json').version, displayBackend: 'X11', startedWithoutHost: true, minimizedWithoutHost: true, registeredAfterHostAppeared: true, singleTray: true, hiddenWithHost: true, restoredFromTrayMenu: true };
    await fs.writeFile(path.join(root, 'docs/late-tray-smoke.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } finally { if (app) await app.close(); host?.kill(); await fs.rm(temporary, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
