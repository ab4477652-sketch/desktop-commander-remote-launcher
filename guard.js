#!/usr/bin/env node
'use strict';

// Safety gate and resource/runtime bootstrap for the DRC launcher.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Load Wispbyte's file-based secrets before any startup gates or child processes.
// Existing panel-provided environment variables take precedence over .env files.
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const contents = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnvFile('/.env');
loadEnvFile(path.join(process.cwd(), '.env'));
console.log('Environment files checked; SSH_PUBLIC_KEY ' +
  (process.env.SSH_PUBLIC_KEY ? 'detected.' : 'not detected.') +
  ' SSH_PORT ' + (process.env.SSH_PORT || 'default (2222)') + '.');

const MIN_NODE = [22, 12, 0];
const CPU_QUOTA = 33250; // 95% of a 35% single-core allowance.
const CPU_PERIOD = 100000;

function versionParts(v) {
  return String(v).replace(/^v/, '').split('.').map(x => Number.parseInt(x, 10) || 0);
}
function isOlder(actual, minimum) {
  const a = versionParts(actual);
  for (let i = 0; i < minimum.length; i++) {
    if ((a[i] || 0) < minimum[i]) return true;
    if ((a[i] || 0) > minimum[i]) return false;
  }
  return false;
}
function command(cmd, args) {
  return spawnSync(cmd, args, { encoding: 'utf8', stdio: 'inherit', env: process.env });
}
function ensureNode() {
  if (!isOlder(process.versions.node, MIN_NODE)) return true;
  if (process.env.DCR_NODE_BOOTSTRAPPED === '1') {
    console.error('Node.js 22.12+ is required. Automatic bootstrap did not provide a new enough runtime.');
    return false;
  }
  console.log('Node.js ' + process.version + ' is too old; downloading a temporary Node.js 22 runtime...');
  const env = { ...process.env, DCR_NODE_BOOTSTRAPPED: '1' };
  const r = spawnSync('npx', ['--yes', '--package=node@22', 'node', path.resolve(__filename)], {
    stdio: 'inherit', env
  });
  if (r.error) console.error('Node.js automatic update failed:', r.error.message);
  process.exit(r.status === null ? 1 : r.status);
}
function updateNpm() {
  const check = spawnSync('npm', ['view', 'npm', 'version'], { encoding: 'utf8', timeout: 20000 });
  if (check.status !== 0 || !check.stdout.trim()) {
    console.log('Could not check the latest npm version; keeping the installed version.');
    return;
  }
  const latest = check.stdout.trim().split(/\s+/).pop();
  const current = spawnSync('npm', ['--version'], { encoding: 'utf8' });
  if (current.status === 0 && isOlder(current.stdout.trim(), versionParts(latest))) {
    console.log('Updating npm ' + current.stdout.trim() + ' to ' + latest + '...');
    const update = command('npm', ['install', '--global', 'npm@' + latest]);
    if (update.status !== 0) console.log('Global npm update was not permitted; continuing with the existing npm.');
  } else if (current.status === 0) {
    console.log('npm ' + current.stdout.trim() + ' is current.');
  }
}
function applyCpuCap() {
  try {
    const lines = fs.readFileSync('/proc/self/cgroup', 'utf8').trim().split('\n');
    const unified = lines.find(line => line.startsWith('0::'));
    if (!unified) throw new Error('cgroup v2 is not active');
    const relative = unified.slice(3).replace(/^\/+/, '');
    const root = path.join('/sys/fs/cgroup', relative);
    const cpuMax = path.join(root, 'cpu.max');
    if (!fs.existsSync(cpuMax)) throw new Error('cpu.max is unavailable');
    const before = fs.readFileSync(cpuMax, 'utf8').trim();
    fs.writeFileSync(cpuMax, CPU_QUOTA + ' ' + CPU_PERIOD);
    const after = fs.readFileSync(cpuMax, 'utf8').trim();
    console.log('CPU quota set to ' + after + ' (33.25% of one CPU; 95% of a 35% allowance). Previous: ' + before);
  } catch (error) {
    console.warn('CPU cap could not be enforced by this host: ' + error.message);
    console.warn('The hosting provider CPU limit, if any, remains in effect.');
  }
}

// DRC is deliberately opt-in. No DRC or SSH child process starts without explicit approval.
if (!['1', 'yes', 'approved'].includes(String(process.env.DRC_START || '').toLowerCase())) {
  console.log('Desktop Commander is NOT started. Set DRC_START=1 in the hosting panel only when you approve startup.');
  process.exit(0);
}

ensureNode();
updateNpm();
applyCpuCap();
require('./index.js');
