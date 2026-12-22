#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Server, utils } = require('ssh2');

const publicKeyText = (process.env.SSH_PUBLIC_KEY || '').trim();
let allowedKey = null;
if (publicKeyText) {
  allowedKey = utils.parseKey(publicKeyText);
  if (!allowedKey || allowedKey instanceof Error || Array.isArray(allowedKey)) {
    throw new Error('SSH_PUBLIC_KEY could not be parsed as one Ed25519 public key.');
  }
  if (allowedKey.type !== 'ssh-ed25519') throw new Error('Only Ed25519 client keys are accepted.');
}

// Passwords are stored as scrypt hashes, never as plaintext.
// Format: scrypt$<32-char-salt-hex>$<128-char-hash-hex>
const passwordHashText = (process.env.SSH_PASSWORD_HASH || '').trim();
let passwordSalt = null;
let passwordHash = null;
if (passwordHashText) {
  const parts = passwordHashText.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt' ||
      !/^[a-f0-9]{32}$/i.test(parts[1]) ||
      !/^[a-f0-9]{128}$/i.test(parts[2])) {
    throw new Error('SSH_PASSWORD_HASH has an invalid format. Expected scrypt$<32 hex salt>$<128 hex hash>.');
  }
  passwordSalt = Buffer.from(parts[1], 'hex');
  passwordHash = Buffer.from(parts[2], 'hex');
}
if (!allowedKey && !passwordHash) {
  throw new Error('Configure SSH_PUBLIC_KEY and/or SSH_PASSWORD_HASH.');
}

const home = process.env.HOME || os.homedir();
const stateDir = path.join(home, '.cache', 'dcr-userland-ssh');
fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
try { fs.chmodSync(stateDir, 0o700); } catch {}

const hostKeyPath = path.join(stateDir, 'host_ed25519');
let hostPrivateKey;
if (fs.existsSync(hostKeyPath)) {
  hostPrivateKey = fs.readFileSync(hostKeyPath);
} else {
  const generated = utils.generateKeyPairSync('ed25519', { comment: 'desktop-commander-userland-ssh' });
  fs.writeFileSync(hostKeyPath, generated.private, { mode: 0o600, flag: 'wx' });
  hostPrivateKey = generated.private;
}

const port = Number(process.env.SSH_PORT || 12518);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('SSH_PORT must be between 1024 and 65535.');
}
const loginName = process.env.SSH_LOGIN_USER || 'drc';
const shellPath = process.env.SSH_SHELL || '/bin/sh';
if (!fs.existsSync(shellPath)) throw new Error('Configured shell does not exist: ' + shellPath);

function verifyPassword(candidate) {
  if (!passwordHash || typeof candidate !== 'string' || candidate.length > 1024) return false;
  try {
    const actual = crypto.scryptSync(candidate, passwordSalt, passwordHash.length, {
      N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024
    });
    return crypto.timingSafeEqual(actual, passwordHash);
  } catch {
    return false;
  }
}

function attachProcess(channel, command, args) {
  const child = spawn(command, args, {
    cwd: home,
    env: { ...process.env, TERM: 'dumb' },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  channel.on('data', data => {
    if (child.stdin.writable) child.stdin.write(data);
  });
  channel.on('close', () => {
    if (child.exitCode === null) child.kill('SIGHUP');
  });
  child.stdout.pipe(channel);
  child.stderr.pipe(channel.stderr);
  child.on('error', error => {
    channel.stderr.write('Unable to start shell: ' + error.message + '\n');
    channel.exit(127);
    channel.close();
  });
  child.on('exit', code => {
    channel.exit(code === null ? 1 : code);
    channel.close();
  });
}

const authMethods = [ ...(allowedKey ? ['publickey'] : []), ...(passwordHash ? ['password'] : []) ];
const server = new Server({
  hostKeys: [hostPrivateKey],
  banner: 'Desktop Commander user-space SSH (Ed25519 public-key and/or scrypt password authentication)'
}, client => {
  let failedAttempts = 0;
  client.on('authentication', ctx => {
    if (ctx.username !== loginName) {
      failedAttempts++;
      return ctx.reject(false, authMethods);
    }

    if (ctx.method === 'publickey' && allowedKey) {
      const allowedBlob = Buffer.from(allowedKey.getPublicSSH());
      if (!ctx.key || ctx.key.algo !== allowedKey.type ||
          !Buffer.isBuffer(ctx.key.data) ||
          !ctx.key.data.equals(allowedBlob)) {
        failedAttempts++;
        return ctx.reject(false, authMethods);
      }
      if (ctx.signature &&
          (!ctx.blob || !ctx.hashAlgo ||
           allowedKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true)) {
        failedAttempts++;
        return ctx.reject(false, authMethods);
      }
      ctx.accept();
      return;
    }

    if (ctx.method === 'password' && passwordHash) {
      if (verifyPassword(ctx.password)) {
        ctx.accept();
        return;
      }
      failedAttempts++;
      return ctx.reject(false, authMethods);
    }

    failedAttempts++;
    ctx.reject(false, authMethods);
    if (failedAttempts >= 5) client.end();
  });

  client.on('ready', () => {
    console.log('SSH client authenticated as ' + loginName + '.');
    client.on('session', (accept, reject) => {
      const session = accept();
      session.on('pty', (_accept, rejectPty) => rejectPty());
      session.on('env', (_accept, rejectEnv) => rejectEnv());
      session.on('shell', (acceptShell, rejectShell) => {
        const channel = acceptShell();
        attachProcess(channel, shellPath, ['-i']);
      });
      session.on('exec', (acceptExec, rejectExec, info) => {
        if (!info || typeof info.command !== 'string' || info.command.length > 4096) {
          return rejectExec();
        }
        const channel = acceptExec();
        attachProcess(channel, shellPath, ['-lc', info.command]);
      });
      session.on('sftp', (_accept, rejectSftp) => rejectSftp());
    });
  });
  client.on('error', error => console.error('SSH client error:', error.message));
});

server.on('error', error => console.error('User-space SSH listener error:', error.message));
server.listen(port, '0.0.0.0', () => {
  console.log('User-space SSH listening on 0.0.0.0:' + port + ' (authentication: ' +
    authMethods.join(' + ') + '; no PTY, SFTP, or forwarding).');
});
