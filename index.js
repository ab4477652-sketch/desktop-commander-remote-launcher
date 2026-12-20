#!/usr/bin/env node
'use strict';

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');

const children = [];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `${command} exited with ${result.status}`).trim());
  }
}

function startSsh() {
  const publicKey = (process.env.SSH_PUBLIC_KEY || '').trim();
  if (!publicKey) {
    console.log('SSH_PUBLIC_KEY is not set; SSH server will not start.');
    return;
  }
  if (!/^ssh-ed25519 [A-Za-z0-9+/]+={0,3}( .*)?$/.test(publicKey)) {
    console.error('SSH_PUBLIC_KEY must contain a valid Ed25519 public key. SSH disabled.');
    return;
  }
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) {
    console.error('OpenSSH setup requires root privileges. Continuing with DRC only.');
    return;
  }

  try {
    if (!fs.existsSync('/usr/sbin/sshd')) {
      if (!fs.existsSync('/usr/bin/apt-get')) throw new Error('apt-get is unavailable; cannot install OpenSSH Server.');
      console.log('Installing OpenSSH Server...');
      run('/usr/bin/apt-get', ['update'], { stdio: 'inherit' });
      run('/usr/bin/apt-get', ['install', '-y', 'openssh-server'], { stdio: 'inherit' });
    }

    if (!fs.existsSync('/home/drc')) {
      run('/usr/sbin/useradd', ['--create-home', '--shell', '/bin/bash', 'drc']);
    }

    const sshDir = '/home/drc/.ssh';
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(sshDir, 0o700);
    fs.writeFileSync(sshDir + '/authorized_keys', publicKey + '\n', { mode: 0o600 });
    fs.chmodSync(sshDir + '/authorized_keys', 0o600);
    run('/usr/bin/chown', ['-R', 'drc:drc', sshDir]);
    run('/usr/bin/ssh-keygen', ['-A']);

    const port = Number.parseInt(process.env.SSH_PORT || '2222', 10);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error('SSH_PORT must be between 1024 and 65535.');
    }

    console.log(`Starting key-only SSH for user drc on port ${port}...`);
    const ssh = spawn('/usr/sbin/sshd', [
      '-D', '-e', '-p', String(port),
      '-o', 'PermitRootLogin=no',
      '-o', 'PasswordAuthentication=no',
      '-o', 'KbdInteractiveAuthentication=no',
      '-o', 'PubkeyAuthentication=yes',
      '-o', 'AllowUsers=drc',
      '-o', 'AuthorizedKeysFile=/home/drc/.ssh/authorized_keys'
    ], { stdio: 'inherit' });
    children.push(ssh);
    ssh.on('error', error => console.error('SSH server error:', error.message));
    ssh.on('exit', code => {
      if (code !== 0 && code !== null) console.error(`SSH server exited with code ${code}.`);
    });
  } catch (error) {
    console.error('SSH setup failed; continuing with DRC only:', error.message);
  }
}

console.log('Starting the official Desktop Commander remote agent...');
console.log('Command: npx @wonderwhy-er/desktop-commander@latest remote');
console.log('Press Ctrl+C to stop.\n');

startSsh();

const drc = spawn('npx', ['--yes', '@wonderwhy-er/desktop-commander@latest', 'remote'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env
});
children.push(drc);

drc.on('error', error => {
  console.error('Failed to start Desktop Commander:', error.message);
  process.exitCode = 1;
});
drc.on('exit', (code, signal) => {
  if (signal) console.log(`Desktop Commander stopped (signal: ${signal}).`);
  else process.exitCode = code ?? 1;
  for (const child of children) {
    if (child !== drc && child.exitCode === null) child.kill('SIGTERM');
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const child of children) {
      if (child.exitCode === null) child.kill(signal);
    }
  });
}
