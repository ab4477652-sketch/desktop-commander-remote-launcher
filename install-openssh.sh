#!/usr/bin/env sh
# Best-effort OpenSSH package installer for common Linux, Android/Termux,
# and macOS environments. Installs packages only; it does not start sshd.

set -eu

say() { printf '%s\n' "$*"; }
fail() { say "ERROR: $*" >&2; exit 1; }

run_privileged() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    fail "This package manager needs administrator privileges, but sudo is unavailable. Run this script as root or install OpenSSH using your host's package manager."
  fi
}

# Termux has its own package manager and normally does not use sudo.
if [ -n "${PREFIX:-}" ] && [ -d "$PREFIX/etc/termux" ] && command -v pkg >/dev/null 2>&1; then
  say "Detected Termux; installing OpenSSH..."
  pkg install -y openssh
  say "OpenSSH package installation completed. Start sshd separately if you need the SSH server."
  exit 0
fi

if command -v sshd >/dev/null 2>&1 && command -v ssh >/dev/null 2>&1; then
  say "OpenSSH client and server commands are already installed."
  exit 0
fi

if command -v apt-get >/dev/null 2>&1; then
  say "Detected APT (Debian/Ubuntu family); installing openssh-server..."
  run_privileged apt-get update
  run_privileged apt-get install -y openssh-server
elif command -v apk >/dev/null 2>&1; then
  say "Detected APK (Alpine); installing openssh..."
  run_privileged apk add --no-cache openssh
elif command -v dnf >/dev/null 2>&1; then
  say "Detected DNF (Fedora/RHEL family); installing OpenSSH server and client..."
  run_privileged dnf install -y openssh-server openssh-clients
elif command -v yum >/dev/null 2>&1; then
  say "Detected YUM (older RHEL family); installing OpenSSH server and client..."
  run_privileged yum install -y openssh-server openssh-clients
elif command -v pacman >/dev/null 2>&1; then
  say "Detected Pacman (Arch family); installing openssh..."
  run_privileged pacman -Sy --noconfirm openssh
elif command -v zypper >/dev/null 2>&1; then
  say "Detected Zypper (openSUSE); installing openssh..."
  run_privileged zypper --non-interactive install openssh
elif command -v brew >/dev/null 2>&1; then
  say "Detected Homebrew; installing openssh..."
  brew install openssh
elif command -v pkg >/dev/null 2>&1; then
  say "Detected BSD pkg; installing openssh-portable..."
  run_privileged pkg install -y openssh-portable
else
  fail "No supported package manager found (apt, apk, dnf, yum, pacman, zypper, Termux pkg, Homebrew, or BSD pkg). Install OpenSSH manually for this OS."
fi

if command -v ssh >/dev/null 2>&1; then
  say "OpenSSH installation command completed; ssh is available."
else
  fail "The package manager returned successfully, but the ssh command was not found. Check the package installation and PATH."
fi

if command -v sshd >/dev/null 2>&1; then
  say "sshd is available. This script deliberately does not start or enable the SSH service."
else
  say "The SSH client is available, but sshd was not found. Check whether your OS splits the server into a separate package."
fi
