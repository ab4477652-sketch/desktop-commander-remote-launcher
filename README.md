# Desktop Commander Remote Launcher

A Node.js wrapper for the official Desktop Commander remote agent.

## Startup permission is required

The launcher is **disabled by default**. It will not start Desktop Commander or the optional SSH service unless you explicitly set this environment variable in your hosting panel:

| Variable | Value | Meaning |
| --- | --- | --- |
| `DRC_START` | `1` | Explicitly approve starting DRC and its optional SSH service |
| `DRC_START` | unset / anything else | Keep DRC stopped |

Do not set `DRC_START=1` until you are ready for the agent to run.

## Runtime checks

- Checks Node.js and bootstraps a temporary Node.js 22 runtime through npm/npx when the current runtime is older than 22.12.
- Checks the installed npm version and attempts to update npm globally when it is outdated. If the host denies global installation, it continues with the existing npm.
- Requires internet access for runtime/package downloads.

## CPU cap

After explicit startup approval, the launcher attempts to apply a Linux cgroup v2 CPU quota of `33250 100000`, equivalent to 33.25% of one CPU core (95% of a 35% allocation). The quota is inherited by child processes, including DRC and SSH.

The cap is best-effort: many managed hosts make cgroup controls read-only. If the host refuses the change, the launcher logs that fact and does not bypass the provider's own limits. It does not change or evade hosting-provider quotas.

## Run

```bash
npm start
```

Keep `DRC_START` unset until you explicitly approve startup. Once approved, set `DRC_START=1` in the host panel and restart the service.

## Optional SSH

Set:
- `SSH_PUBLIC_KEY`: your Ed25519 public key (never the private key)
- `SSH_PORT`: an inbound TCP port allocated by the host

Bundled OpenSSH removes the install-time dependency on `apt-get`, but starting `sshd` still requires suitable Linux permissions and a host-exposed TCP port. SSH setup failure does not prevent DRC from starting after approval.

## Security

SSH is public-key-only, disallows root/password login, and uses an unprivileged `drc` account. Never upload or commit your private SSH key.
