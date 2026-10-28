'use strict';
// Run with: dbus-run-session -- node scripts/tray-smoke.cjs
const { spawn } = require('node:child_process');
const path = require('node:path');
const host = spawn('/usr/bin/python3', [path.join(__dirname, 'tray-host.py'), 'host']);
let started = false;
const timer = setTimeout(() => { host.kill(); process.exitCode = 1; }, 10000);
host.stdout.on('data', chunk => {
  if (started || !chunk.toString().includes('READY')) return;
  started = true; clearTimeout(timer);
  const smoke = spawn(process.execPath, [path.join(__dirname, 'smoke.cjs')], { env: { ...process.env, CODEX_METER_TRAY_TEST: '1' }, stdio: 'inherit' });
  smoke.on('exit', code => { host.kill(); process.exitCode = code; });
});
host.stderr.pipe(process.stderr);
host.on('error', () => { clearTimeout(timer); process.exitCode = 1; });
