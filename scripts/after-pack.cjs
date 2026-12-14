'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'linux') return;
  // extraResources excludes matching files from app.asar. Both runtimes need them.
  for (const name of ["package.json", "src/codex.cjs", "src/quota.cjs", "scripts/weekly-watch.cjs"]) {
    const dest = path.join(context.appOutDir, "resources", "weekly", name);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(__dirname, "..", name), dest);
  }
  const executables = new Set(['codex-meter', 'chrome-sandbox', 'chrome_crashpad_handler']);
  async function visit(directory) {
    await fs.chmod(directory, 0o755);
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) await fs.chmod(file, directory === context.appOutDir && executables.has(entry.name) ? 0o755 : 0o644);
    }
  }
  await visit(context.appOutDir);
};
