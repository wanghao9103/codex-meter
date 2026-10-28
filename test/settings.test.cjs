'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readSettings, writeSettings, DEFAULTS } = require('../src/settings.cjs');
test('settings recover from invalid JSON and whitelist accepted fields', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'meter-settings-'));
  try {
    const file = path.join(root, 'settings.json');
    await fs.writeFile(file, '{');
    assert.deepEqual(await readSettings(file), DEFAULTS);
    await writeSettings(file, { refreshSeconds: -1, closeToTray: false, codexPath: '/tmp/codex', widgetTheme: 'light', token: 'DO_NOT_SAVE' });
    const saved = await readSettings(file);
    assert.equal(saved.refreshSeconds, 60); assert.equal(saved.closeToTray, false);
    assert.equal(saved.widgetTheme, 'light');
    assert.ok(!(await fs.readFile(file, 'utf8')).includes('DO_NOT_SAVE'));
    await writeSettings(file, { widgetTheme: 'invalid' });
    assert.equal((await readSettings(file)).widgetTheme, 'dark');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
