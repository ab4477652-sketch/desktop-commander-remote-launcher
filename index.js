#!/usr/bin/env node
'use strict';

const { spawn } = require('node:child_process');

const command = 'npx';
const args = ['--yes', '@wonderwhy-er/desktop-commander@latest', 'remote'];

console.log('Starting the official Desktop Commander remote agent...');
console.log('Command: npx @wonderwhy-er/desktop-commander@latest remote');
console.log('Press Ctrl+C to stop.\n');

const child = spawn(command, args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env
});

child.on('error', (error) => {
  console.error('Failed to start Desktop Commander:', error.message);
  process.exitCode = 1;
});

child.on('exit', (code, signal) => {
  if (signal) {
    console.log(`Desktop Commander stopped (signal: ${signal}).`);
    return;
  }
  process.exitCode = code ?? 1;
});
