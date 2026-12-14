'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { normalizeResponse } = require('./quota.cjs');

class MeterError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
async function executable(file) {
  try { await fs.access(file, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK); return (await fs.stat(file)).isFile(); } catch { return false; }
}
async function searchNative(root, depth = 0) {
  if (depth > 9) return null;
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    const file = path.join(root, entry.name);
    if (entry.isFile() && /^codex(?:\.exe)?$/i.test(entry.name) && await executable(file)) return file;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.name.startsWith('.')) {
      const result = await searchNative(path.join(root, entry.name), depth + 1);
      if (result) return result;
    }
  }
  return null;
}
async function findCodex(custom = '') {
  if (custom) {
    if (!path.isAbsolute(custom) || /\.(cmd|bat|ps1)$/i.test(custom) || !await executable(custom))
      throw new MeterError('INVALID_PATH', '所选文件不可执行，请选择 Codex 原生程序（Windows 为 codex.exe）。');
    return custom;
  }
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = process.platform === 'win32'
    ? dirs.map(dir => path.join(dir, 'codex.exe'))
    : [...dirs.map(dir => path.join(dir, 'codex')), '/usr/lib/chatgpt/resources/codex', '/opt/Codex/resources/codex', '/opt/ChatGPT/resources/codex', path.join(os.homedir(), '.local/bin/codex')];
  for (const file of candidates) if (await executable(file)) return file;
  const roots = process.platform === 'win32'
    ? [process.env.APPDATA && path.join(process.env.APPDATA, 'npm/node_modules/@openai'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs/Codex'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs/ChatGPT'),
      ...dirs.map(dir => path.join(dir, 'node_modules/@openai'))]
    : [path.join(os.homedir(), '.local/share/npm/lib/node_modules/@openai')];
  for (const root of [...new Set(roots.filter(Boolean))]) {
    const file = await searchNative(root);
    if (file) return file;
  }
  throw new MeterError('NOT_FOUND', '未找到 Codex。请安装 Codex CLI 并登录，或在设置中选择 Codex 程序。');
}

function readQuota(command, { signal, onAccount, timeoutMs = 30000, args = ['app-server', '--listen', 'stdio://'] } = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    // Electron-as-Node is only needed by the isolated smoke fixture, never by Codex.
    if (args.includes('--meter-fixture')) env.ELECTRON_RUN_AS_NODE = '1';
    else delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env, shell: false });
    let buffer = '', account = null, settled = false, phase = 'initialize';
    let killTimer;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      child.stdin.end();
      child.kill();
      killTimer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 1200);
      killTimer.unref();
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(new MeterError('CANCELLED', '已取消刷新。'));
    const timer = setTimeout(() => finish(new MeterError('TIMEOUT', '额度读取超时，请检查网络或稍后重试。')), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    const send = (value) => { if (!settled && !child.stdin.destroyed) child.stdin.write(JSON.stringify(value) + '\n'); };
    child.stdin.on('error', () => finish(new MeterError('PROCESS_ERROR', '无法与 Codex 通信，请检查程序版本。')));
    child.on('error', () => finish(new MeterError('START_FAILED', 'Codex 启动失败，请检查程序路径及执行权限。')));
    child.on('close', () => { clearTimeout(killTimer); finish(new MeterError('PROCESS_EXIT', 'Codex 提前退出，请在终端确认 codex app-server 可以启动。')); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += chunk.toString('utf8');
      if (buffer.length > 4 * 1024 * 1024) return finish(new MeterError('PROTOCOL_ERROR', 'Codex 返回的数据过大。'));
      let index;
      while ((index = buffer.indexOf('\n')) !== -1 && !settled) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.method && msg.id !== undefined) {
          send({ id: msg.id, error: { code: -32601, message: 'Read-only monitor: method not supported' } }); continue;
        }
        if (![1, 2, 3].includes(msg.id)) continue;
        if (msg.error) {
          const code = msg.error.code === -32601 ? 'UNSUPPORTED' : 'READ_FAILED';
          return finish(new MeterError(code, code === 'UNSUPPORTED' ? 'Codex 版本不支持额度接口，请更新 Codex。' : '额度读取失败，请检查网络，并确认 Codex 的 ChatGPT 登录仍然有效。'));
        }
        if (msg.id === 1 && phase === 'initialize') {
          phase = 'account';
          send({ method: 'initialized', params: {} });
          send({ id: 2, method: 'account/read', params: { refreshToken: false } });
        } else if (msg.id === 2 && phase === 'account') {
          account = msg.result?.account;
          if (!account) return finish(new MeterError('LOGIN_REQUIRED', '请先在 Codex 中使用 ChatGPT 账号登录，再刷新额度。'));
          if (account.type !== 'chatgpt') return finish(new MeterError('AUTH_UNSUPPORTED', '当前为 API Key 或其他登录方式；此工具读取 ChatGPT 套餐额度，请切换 ChatGPT 登录。'));
          onAccount?.(account);
          phase = 'limits'; send({ id: 3, method: 'account/rateLimits/read' });
        } else if (msg.id === 3 && phase === 'limits') {
          if (!msg.result || (!msg.result.rateLimits && !msg.result.rateLimitsByLimitId)) return finish(new MeterError('INVALID_RESPONSE', '服务端没有返回可识别的额度数据。'));
          finish(null, normalizeResponse(msg.result, account));
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'codex_meter', title: 'Codex Meter', version: require('../package.json').version }, capabilities: null } });
  });
}
module.exports = { findCodex, readQuota, MeterError };
