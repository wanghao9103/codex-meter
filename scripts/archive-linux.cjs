'use strict';
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { version } = require('../package.json');
const root = path.resolve(__dirname, '..');
const output = path.join(root, `release/Codex-Meter-${version}-linux-x64.tar.gz`);
execFileSync('tar', ['-czf', output, '-C', path.join(root, 'release/linux-unpacked'), '.'], { stdio: 'inherit' });
console.log(`Linux archive: ${output}`);
