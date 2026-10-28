'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const DEFAULTS = { refreshSeconds: 60, closeToTray: true, startHidden: false, codexPath: '', widgetTheme: 'dark' };
function validateSettings(value) {
  return {
    refreshSeconds: [30, 60, 120, 300].includes(value?.refreshSeconds) ? value.refreshSeconds : 60,
    closeToTray: typeof value?.closeToTray === 'boolean' ? value.closeToTray : true,
    startHidden: typeof value?.startHidden === 'boolean' ? value.startHidden : false,
    codexPath: typeof value?.codexPath === 'string' && value.codexPath.length < 4096 ? value.codexPath : '',
    widgetTheme: value?.widgetTheme === 'light' ? 'light' : 'dark'
  };
}
async function readSettings(file) {
  try { return validateSettings(JSON.parse(await fs.readFile(file, 'utf8'))); } catch { return { ...DEFAULTS }; }
}
async function writeSettings(file, value) {
  const settings = validateSettings(value);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(settings, null, 2), { mode: 0o600 });
  await fs.rename(temporary, file);
  return settings;
}
module.exports = { DEFAULTS, validateSettings, readSettings, writeSettings };
