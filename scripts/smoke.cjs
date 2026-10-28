'use strict';
const { _electron: electron } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const project = path.resolve(__dirname, '..');
async function until(check, timeout = 35000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 200)); }
  throw new Error('Timed out waiting for asynchronous state');
}
(async () => {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-meter-smoke-'));
  await fs.mkdir(path.join(project, 'docs/screenshots'), { recursive: true });
  const env = { ...process.env, CODEX_METER_SMOKE: '1', CODEX_METER_TEST_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  let desktop;
  const results = [];
  try {
    desktop = await electron.launch({ args: [project], env, timeout: 30000 });
    const page = await desktop.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.querySelector('.amount')?.textContent === '64');
    assert.equal(await page.locator('.amount').allTextContents().then(x => x.join(',')), '64,72');
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
    results.push('真实 Electron 窗口通过隔离 stdio 数据源显示双额度，渲染层无 Node 权限');
    await page.screenshot({ path: path.join(project, 'docs/screenshots/overview.png') });
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'default window should fit vertically');
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(720, 600));
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('#settings-open').click();
    await page.locator('#refresh-seconds').selectOption('120');
    await page.locator('#save').click();
    await page.waitForFunction(() => document.querySelector('#interval').textContent.includes('120'));
    assert.equal(JSON.parse(await fs.readFile(path.join(userData, 'settings.json'))).refreshSeconds, 120);
    results.push('最小窗口无横向溢出，设置可保存');
    await page.waitForFunction(() => document.querySelector('#status').textContent === '已连接 Codex');
    await desktop.evaluate(() => { process.env.METER_FIXTURE_MODE = 'error'; });
    await page.locator('#refresh').click();
    await page.waitForFunction(() => !document.querySelector('#error').hidden);
    assert.equal(await page.locator('.amount').first().textContent(), '64');
    assert.ok((await page.locator('#status').textContent()).includes('上次数据'));
    assert.ok(!(await page.locator('body').textContent()).includes('secret'));
    results.push('失败保留旧数据并明确标记，原始错误中的敏感内容未显示');
    await desktop.evaluate(() => { process.env.METER_FIXTURE_MODE = 'weekly-only'; });
    await page.locator('#refresh').click();
    await page.waitForFunction(() => document.querySelector('#error').hidden && document.querySelector('.empty-value')?.textContent === '未提供');
    assert.equal(await page.locator('.amount').count(), 1);
    results.push('仅周额度不会伪造每日 0%');
    await desktop.evaluate(() => { process.env.METER_FIXTURE_MODE = 'multiple'; });
    await page.locator('#refresh').click();
    await page.waitForFunction(() => !document.querySelector('#bucket-label').hidden);
    await page.locator('#bucket').selectOption('review');
    assert.ok((await page.locator('.card-title h2').allTextContents()).includes('每日额度'));
    assert.equal(await page.locator('script').count(), 1);
    results.push('多额度池切换及每日周期显示通过');
    const trayState = await page.evaluate(() => window.meter.get());
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await page.waitForTimeout(400);
    const hidden = await desktop.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { visible: w.isVisible(), minimized: w.isMinimized() }; });
    assert.ok(trayState.trayAvailable ? !hidden.visible : hidden.minimized);
    results.push(trayState.trayAvailable ? '关闭窗口真实隐藏到可用托盘' : '无托盘宿主时关闭回退到最小化');
    if (process.env.CODEX_METER_TRAY_TEST === '1') {
      assert.equal(trayState.trayAvailable, true);
      const { stdout } = await run('/usr/bin/python3', [path.join(project, 'scripts/tray-host.py'), 'restore']);
      assert.equal(JSON.parse(stdout).menuQuotaAndReset, true);
      await page.waitForTimeout(200);
      assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
      results.push('真实 D-Bus 托盘唯一注册，菜单含额度/重置时间，点击菜单恢复窗口');
      await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    }
    const second = spawn(require('electron'), [project], { env, stdio: 'ignore' });
    await new Promise((resolve, reject) => { const timer = setTimeout(() => { second.kill(); reject(new Error('second instance timeout')); }, 10000); second.on('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('second instance failed: ' + code)); }); });
    await page.waitForTimeout(300);
    assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
    assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
    results.push('第二次启动恢复原窗口且保持单实例');
    if (process.env.CODEX_METER_TRAY_TEST === '1') {
      await page.evaluate(async () => { const s = await window.meter.get(); await window.meter.saveSettings({ ...s.settings, refreshSeconds: 30 }); });
      await until(() => page.evaluate(async () => !(await window.meter.get()).refreshing));
      const before = await page.evaluate(async () => (await window.meter.get()).snapshot.fetchedAt);
      await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
      await until(() => page.evaluate(async previous => (await window.meter.get()).snapshot.fetchedAt > previous, before));
      assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
      results.push('窗口保持隐藏时，30 秒后台自动刷新仍成功');
    }
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(project, process.env.CODEX_METER_TRAY_TEST === '1' ? 'docs/tray-smoke.json' : 'docs/desktop-smoke.json'), JSON.stringify({ testedAt: new Date().toISOString(), platform: process.platform, electron: await desktop.evaluate(() => process.versions.electron), results }, null, 2));
    console.log(results.join('\n'));
  } finally { if (desktop) await desktop.close(); await fs.rm(userData, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
