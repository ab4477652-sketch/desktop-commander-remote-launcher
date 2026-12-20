# Desktop Commander Remote Launcher

A minimal Node.js wrapper that starts the **official Desktop Commander remote agent**:

```bash
npx --yes @wonderwhy-er/desktop-commander@latest remote
```

## Requirements

- Node.js 18 or newer (Node.js 22 LTS recommended)
- npm / npx and internet access
- Optional SSH server: Linux, root privileges, a supported CPU architecture, and an allocated inbound TCP port

## Run

```bash
npm start
```

Or run `node index.js` directly.

## Optional bundled OpenSSH server

The launcher downloads a statically linked OpenSSH archive from this repository's GitHub Release, verifies it against `SHA256SUMS`, and caches it under the user's home cache directory. It does not need `apt-get`.

Set these environment variables in your hosting panel:

| Variable | Value |
| --- | --- |
| `SSH_PUBLIC_KEY` | Your Ed25519 public key (the complete one-line `.pub` key) |
| `SSH_PORT` | An allocated TCP port, such as `2222` |

The SSH service uses public-key authentication only, disables root and password login, and uses the unprivileged `drc` account without sudo access. Never upload or commit your private key.

### Build and publish the OpenSSH assets

1. Open the repository's **Actions** tab.
2. Select **Build bundled OpenSSH**.
3. Choose **Run workflow** and keep the default version `10.6p2`, or enter a newer official Portable OpenSSH release.
4. Wait for every architecture job and the release job to succeed.

The workflow targets Linux x86-64, ARM64, ARMv7, x86 32-bit, POWER little-endian, and IBM Z. This is broad Linux coverage, not literally every CPU/OS combination. Builds require a compatible Linux kernel and host permissions.

## Hosting limitations

Bundling OpenSSH removes the install-time dependency on `apt-get`; it does **not** remove the need for root privileges to create accounts and start sshd. The host must also expose the selected inbound TCP port. If SSH setup fails, the launcher logs the reason and continues with Desktop Commander only.

Some managed game-server hosts do not provide root access or public port allocation. In that case, SSH cannot run there.

## Important

This repository does not modify or repackage Desktop Commander. It launches the upstream npm package and follows its official setup and connection prompts.

## License

MIT
