'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
(async () => {
  if (process.platform !== 'linux') throw new Error('This launcher is for Linux. Use the Windows installer on Windows.');
  const root = path.resolve(__dirname, '..');
  const binary = path.join(root, 'release/linux-unpacked/codex-meter');
  await fs.access(binary, fs.constants.X_OK);
  const directory = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'applications');
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, 'codex-meter.desktop');
  const quote = value => '"' + value.replace(/[\\"`$]/g, '\\$&').replace(/%/g, '%%') + '"';
  await fs.writeFile(file, `[Desktop Entry]\nType=Application\nName=Codex Meter\nComment=查看 Codex 额度与重置时间\nExec=${quote(binary)} --ozone-platform=x11\nIcon=${path.join(root, 'assets/icon.png')}\nTerminal=false\nCategories=Utility;\nStartupWMClass=codex-meter\n`, { mode: 0o644 });
  console.log(`已创建当前用户应用菜单入口：${file}`);
  if (process.argv.includes('--launch')) {
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(binary, ['--ozone-platform=x11'], { detached: true, stdio: 'ignore', env }); child.unref();
    console.log('已启动 Codex Meter。');
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
