#!/usr/bin/env node
'use strict';
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const children = [];
const REPO = 'ab4477652-sketch/desktop-commander-remote-launcher';

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...options });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || cmd + ' exited with ' + r.status).trim());
  return r;
}
function archName() {
  return ({ x64: 'x86_64', arm64: 'aarch64', arm: 'armv7', ia32: 'x86', ppc64: 'ppc64le', s390x: 's390x' })[process.arch] || null;
}
async function fetchResponse(url, headers = {}) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'DRC-OpenSSH-Bootstrap', ...headers } });
  if (!r.ok) throw new Error('Download failed (' + r.status + '): ' + url);
  return r;
}
async function fetchBuffer(url, headers = {}) {
  const r = await fetchResponse(url, headers);
  return Buffer.from(await r.arrayBuffer());
}
async function bundledOpenSsh() {
  const arch = archName();
  if (process.platform !== 'linux' || !arch) throw new Error('No bundled OpenSSH build for ' + process.platform + '/' + process.arch + '.');
  const file = 'openssh-linux-' + arch + '.tar.gz';
  const release = await (await fetchResponse('https://api.github.com/repos/' + REPO + '/releases/latest', { Accept: 'application/vnd.github+json' })).json();
  if (!release || !release.tag_name || !Array.isArray(release.assets)) throw new Error('Could not identify the latest bundled OpenSSH release.');
  const assetUrl = name => {
    const asset = release.assets.find(x => x.name === name);
    if (!asset) throw new Error('Latest bundled OpenSSH release has no ' + name + ' asset. Run the build workflow first.');
    return asset.browser_download_url;
  };
  const cache = path.join(process.env.HOME || os.homedir(), '.cache', 'desktop-commander-remote-launcher', 'openssh-' + release.tag_name.replace(/[^A-Za-z0-9._-]/g, '_'));
  const sshd = path.join(cache, 'bin', 'sshd');
  if (fs.existsSync(sshd)) return cache;
  console.log('Downloading bundled OpenSSH release ' + release.tag_name + ' for ' + arch + '...');
  const [archive, sums] = await Promise.all([fetchBuffer(assetUrl(file)), fetchBuffer(assetUrl('SHA256SUMS'))]);
  const entry = sums.toString('utf8').split(/\r?\n/).find(x => x.trim().endsWith('  ' + file));
  if (!entry) throw new Error('No SHA256SUMS entry for ' + file + '.');
  const expected = entry.trim().split(/\s+/)[0].toLowerCase();
  const actual = crypto.createHash('sha256').update(archive).digest('hex');
  if (actual !== expected) throw new Error('OpenSSH archive checksum verification failed.');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dcr-openssh-'));
  try {
    const archivePath = path.join(tmp, file);
    fs.writeFileSync(archivePath, archive);
    fs.mkdirSync(cache, { recursive: true });
    run('tar', ['-xzf', archivePath, '-C', cache, '--no-same-owner', '--no-same-permissions']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (!fs.existsSync(sshd)) throw new Error('OpenSSH archive did not contain bin/sshd.');
  fs.chmodSync(sshd, 0o755);
  return cache;
}
function ensureAccount(name, args) {
  const check = spawnSync('id', ['-u', name], { stdio: 'ignore' });
  if (check.status !== 0) run('useradd', args);
}
function startTcpDiagnostic() {
  if (process.env.TCP_DIAGNOSTIC !== '1') return;
  const net = require('node:net');
  const port = Number(process.env.TCP_DIAGNOSTIC_PORT || '12518');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) { console.error('TCP diagnostic disabled: invalid port.'); return; }
  const server = net.createServer(socket => { console.log('TCP diagnostic connection received.'); socket.end('DRC-TCP-DIAGNOSTIC-OK\n'); });
  server.on('error', error => console.error('TCP diagnostic listener failed:', error.message));
  server.listen(port, '0.0.0.0', () => console.log('Temporary TCP diagnostic listening on 0.0.0.0:' + port + ' for 180 seconds.'));
  const timer = setTimeout(() => server.close(() => console.log('TCP diagnostic listener closed.')), 180000); timer.unref();
}
async function startSsh() {
  const key = (process.env.SSH_PUBLIC_KEY || '').trim();
  if (!key) { console.log('SSH_PUBLIC_KEY is not set; SSH server will not start.'); return; }
  if (!/^ssh-ed25519 [A-Za-z0-9+/]+={0,3}( .*)?$/.test(key)) { console.error('SSH_PUBLIC_KEY must be an Ed25519 public key. SSH disabled.'); return; }
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) {
    if (process.env.SSH_MODE !== 'userland') {
      console.log('Non-root SSH is disabled. Set SSH_MODE=userland to enable the separate Node.js SSH server.');
      return;
    }
    try {
      const home = process.env.HOME || os.homedir();
      const runtime = path.join(home, '.cache', 'dcr-userland-ssh-runtime');
      const modulePath = path.join(runtime, 'node_modules', 'ssh2');
      if (!fs.existsSync(modulePath)) {
        console.log('Installing isolated user-space SSH runtime (ssh2)...');
        run('npm', ['install', '--prefix', runtime, '--no-save', '--omit=optional', '--no-audit', '--no-fund', 'ssh2@1.17.0']);
      }
      const child = spawn(process.execPath, [path.join(__dirname, 'ssh-userland.js')], {
        stdio: 'inherit',
        env: { ...process.env, NODE_PATH: path.join(runtime, 'node_modules') }
      });
      children.push(child);
      child.on('error', e => console.error('User-space SSH process error:', e.message));
      child.on('exit', code => { if (code !== 0 && code !== null) console.error('User-space SSH server exited with code ' + code + '.'); });
    } catch (e) {
      console.error('User-space SSH setup failed; continuing with DRC only:', e.message);
    }
    return;
  }
  try {
    const root = await bundledOpenSsh();
    const bin = path.join(root, 'bin');
    const sshd = path.join(bin, 'sshd');
    const keygen = path.join(bin, 'ssh-keygen');
    const sftp = path.join(root, 'libexec', 'sftp-server');
    ensureAccount('drc', ['--create-home', '--shell', '/bin/sh', 'drc']);
    ensureAccount('sshd', ['--system', '--no-create-home', '--shell', '/sbin/nologin', 'sshd']);
    const sshDir = '/home/drc/.ssh';
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(sshDir, 0o700);
    fs.writeFileSync(path.join(sshDir, 'authorized_keys'), key + '\n', { mode: 0o600 });
    fs.chmodSync(path.join(sshDir, 'authorized_keys'), 0o600);
    run('chown', ['-R', 'drc:drc', sshDir]);
    const configDir = path.join(root, 'etc');
    fs.mkdirSync(configDir, { recursive: true });
    const hostKey = path.join(configDir, 'ssh_host_ed25519_key');
    if (!fs.existsSync(hostKey)) run(keygen, ['-q', '-t', 'ed25519', '-N', '', '-f', hostKey]);
    fs.chmodSync(hostKey, 0o600);
    fs.mkdirSync('/var/empty', { recursive: true, mode: 0o755 });
    fs.chmodSync('/var/empty', 0o755);
    const portText = process.env.SSH_PORT || '2222';
    if (!/^\d+$/.test(portText) || Number(portText) < 1024 || Number(portText) > 65535) throw new Error('SSH_PORT must be between 1024 and 65535.');
    const config = [
      'Port ' + Number(portText), 'ListenAddress 0.0.0.0', 'HostKey ' + hostKey,
      'PidFile ' + path.join(configDir, 'sshd.pid'),
      'AuthorizedKeysFile ' + path.join(sshDir, 'authorized_keys'),
      'PasswordAuthentication no', 'KbdInteractiveAuthentication no',
      'PubkeyAuthentication yes', 'PermitRootLogin no', 'AllowUsers drc',
      'UsePAM no', 'UseDNS no', 'StrictModes yes',
      'Subsystem sftp ' + sftp, 'AllowTcpForwarding no', 'X11Forwarding no'
    ].join('\n') + '\n';
    const configPath = path.join(configDir, 'sshd_config');
    fs.writeFileSync(configPath, config, { mode: 0o600 });
    run(sshd, ['-t', '-f', configPath]);
    console.log('Starting bundled OpenSSH for user drc on port ' + Number(portText) + ' (public-key only)...');
    const child = spawn(sshd, ['-D', '-e', '-f', configPath], { stdio: 'inherit' });
    children.push(child);
    child.on('error', e => console.error('SSH server error:', e.message));
    child.on('exit', code => { if (code !== 0 && code !== null) console.error('SSH server exited with code ' + code + '.'); });
  } catch (e) { console.error('Bundled OpenSSH setup failed; continuing with DRC only:', e.message); }
}
console.log('Starting the official Desktop Commander remote agent...');
console.log('Command: npm exec --yes --package=@wonderwhy-er/desktop-commander@latest -- desktop-commander remote');
console.log('Press Ctrl+C to stop.\n');
(async () => {
  startTcpDiagnostic();
  await startSsh();
  // Invoke the package's declared binary explicitly; this is more reliable on hosted images.
  // Give each launch an isolated writable npm cache. Shared npx caches can
  // collide during interrupted/restarted installs (ENOTEMPTY rename failures).
  const npmCache = fs.mkdtempSync(path.join(os.tmpdir(), 'dcr-npm-cache-'));
  const npmEnv = {
    ...process.env,
    npm_config_cache: npmCache,
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
    // The hosted plan has a 1 GB disk; skip optional platform binaries
    // that are not required to launch the remote agent.
    npm_config_omit: 'optional',
    npm_config_maxsockets: '2'
  };
  process.once('exit', () => {
    try { fs.rmSync(npmCache, { recursive: true, force: true }); } catch {}
  });
  const drc = spawn('npm', ['exec', '--yes', '--omit=optional', '--package=@wonderwhy-er/desktop-commander@latest', '--', 'desktop-commander', 'remote'], {
    stdio: 'inherit', shell: false, env: npmEnv
  });
  children.push(drc);
  drc.on('error', e => { console.error('Failed to start Desktop Commander:', e.message); process.exitCode = 1; });
  drc.on('exit', (code, signal) => {
    if (signal) console.log('Desktop Commander stopped (signal: ' + signal + ').');
    else process.exitCode = code ?? 1;
    for (const child of children) if (child !== drc && child.exitCode === null) child.kill('SIGTERM');
  });
})();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  for (const child of children) if (child.exitCode === null) child.kill(signal);
});ÿ