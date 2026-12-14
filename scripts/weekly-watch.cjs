'use strict';
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {readQuota} = require('../src/codex.cjs');
const command = process.env.CODEX_METER_CLI || process.env.HOME + '/.local/bin/codex';

async function sample() {
  let owner;
  const q = await readQuota(command, {onAccount(a) {
    if (a.email) owner = createHash('sha256').update(a.email).digest('hex');
  }});
  const b = q.buckets.find(b => b.id === 'codex');
  const w = b?.windows.find(w => w.minutes === 10080);
  if (!owner || !w) throw Error('Missing weekly limit or account');
  return {owner, used:w.used, reset:w.resetsAt,
    allowed:q.ordinaryUsageAllowed === true && !b.spendControlReached && !b.reached &&
      b.windows.every(x => x.used < 100)};
}

async function check(prev, read, save, activate) {
  const cur = await read();
  if (!prev) return save(cur);
  if (prev.owner !== cur.owner) throw Error('Account changed');
  // A small request may still display 0% used. Only rearm after actual
  // usage or expiry of the previously observed window.
  if (!cur.used && prev.sent && !prev.reset && (!cur.reset || cur.reset <= Date.now())) return;
  const expired = prev.reset && prev.reset <= Date.now();
  if (cur.used > 0 || (!prev.used && !expired)) return save(cur);
  if (!cur.allowed) throw Error('Usage blocked');
  const next = await read();
  if (next.owner !== cur.owner || !next.allowed || next.reset !== cur.reset || next.used)
    throw Error('Reset not confirmed');
  // Persist before sending, even if the CLI times out after submitting.
  save({...next, reset: next.reset > Date.now() ? next.reset : null, sent:true});
  activate();
}

function run() {
  const file = 'weekly.json';
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null;
  return check(prev, sample, s => {
    if (JSON.stringify(prev) === JSON.stringify(s)) return;
    fs.writeFileSync(file+'.new', JSON.stringify(s), {mode:0o600});
    fs.renameSync(file+'.new', file);
    console.log('Weekly baseline updated');
  }, () => {
    execFileSync(command,['exec','--ephemeral','--ignore-user-config','--ignore-rules',
      '--skip-git-repo-check','--sandbox','read-only','只回复 OK，不使用任何工具。'],
      {stdio:'ignore',timeout:90000,env:{...process.env,OPENAI_API_KEY:'',CODEX_API_KEY:''}});
    console.log('Activation request completed');
  });
}
if (require.main === module) run().catch(e => {console.error(e.code || e.message);process.exitCode=1;});
module.exports = {check};
