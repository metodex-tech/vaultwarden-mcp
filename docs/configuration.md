# Configuration reference

The server is configured with environment variables; the `init` and `config` commands only help you prepare files and client snippets. A commented template is in [`.env.example`](../.env.example).

- [Environment variables](#environment-variables)
- [Command line](#command-line)
- [Data directory layout](#data-directory-layout)

## Environment variables

### Vault and policy

| Variable | Default | Description |
|---|---|---|
| `VW_POLICY` (alias `VW_ALLOWLIST`) | `/policy/allowlist.json` | Policy file path. Missing file = deny everything. See [policy.md](policy.md) |
| `VW_SESSION_FILE` | `$CREDENTIALS_DIRECTORY/bw-session` if present | File with the `bw` session key (alternatively set `BW_SESSION`). Re-read on every call; UTF-8, UTF-16 and BOMs are accepted |
| `BITWARDENCLI_APPDATA_DIR` | bw default | Bitwarden CLI state directory (server URL, login). The Docker image sets `/bw` |
| `BW_CLI_PATH` | `bw` | Bitwarden CLI: a name looked up in `PATH` or a path. A `.js` file runs with the current Node. On Windows `bw` is found via `PATHEXT`; `bw.exe` runs directly and an npm `bw.cmd` shim runs its JS entry (`@bitwarden/cli/build/bw.js`), never through a shell |
| `VW_SYNC_INTERVAL` | `300` | Seconds between automatic `bw sync` runs (on `list_item_metadata`, and on a cache miss when reading an item). `0` disables it — e.g. if a cron job already syncs |

### Approval, limits and audit

| Variable | Default | Description |
|---|---|---|
| `VW_APPROVAL` | `never` | Default approval mode (`never` / `always`) when the policy doesn't set one |
| `VW_AUDIT_LOG` | — | Also append audit JSON lines (always written to stderr) to this file |
| `VW_STATE_DIR` | — | Persist `use_secret` `maxUses` counters in `use-counts.json` here (shared by all processes; per user under `users/` in multi-user mode). Without it, counters live in memory and reset when the process exits |

### HTTP transport

| Variable | Default | Description |
|---|---|---|
| `VW_TRANSPORT` | `stdio` | `http` is equivalent to `serve --http` |
| `VW_HTTP_HOST` / `VW_HTTP_PORT` | `127.0.0.1` / `3000` | HTTP listen address |
| `VW_PUBLIC_URL` | — | External base URL, e.g. `https://vault-mcp.example.com` (required for OIDC) |
| `VW_ALLOWED_HOSTS` | public URL host + loopback | `Host` header allowlist (DNS-rebinding protection) |
| `VW_SESSION_IDLE_SECONDS` | `1800` | Idle MCP session expiry |
| `VW_AUTH` | inferred | `oidc`, `token` or `none` (`none` only on loopback) |
| `VW_HTTP_TOKEN` / `VW_HTTP_TOKEN_FILE` | — | Static bearer token (≥ 24 chars) |

### OIDC and multi-user (experimental)

Covered by unit tests, not yet verified in a production deployment. See [oidc.md](oidc.md).

| Variable | Default | Description |
|---|---|---|
| `VW_OIDC_ISSUER` / `VW_OIDC_AUDIENCE` | — | OIDC issuer URL and expected `aud` |
| `VW_OIDC_REQUIRED_SCOPES` | — | Comma-separated scopes every token must have |
| `VW_USERS_DIR` | — | Enables multi-user mode: one sub-directory per OIDC user |
| `VW_ALLOWED_USERS` | everyone authenticated | Comma-separated `sub`, email or username allowlist |

### Debugging

| Variable | Default | Description |
|---|---|---|
| `VW_DEBUG` | — | Print stack traces for fatal errors |

## Command line

From a git checkout run `node src/cli.js <command>`; after `npm install -g @metodex/vaultwarden-mcp` (or `npm install -g .` in a checkout) the command is `vaultwarden-mcp <command>`.

| Command | What it does |
|---|---|
| `serve` (default) | Run the MCP server over stdio |
| `serve --http` | Run the Streamable HTTP server (`VW_HTTP_HOST` / `VW_HTTP_PORT`) |
| `init [--data-dir DIR]` | Create a data dir with a deny-all `policy.json` and print the login/unlock commands for your OS |
| `config <client> [options]` | Print a ready-to-paste client config — see [clients.md](clients.md) |
| `--version`, `help` | Version and usage |

`/app/src/server.js` (in the image) and `src/server.js` are kept as stable entry points equivalent to `serve`.

## Data directory layout

`init` (default `~/.config/vaultwarden-mcp`, on Windows `%USERPROFILE%\.config\vaultwarden-mcp`) and the compose setup (`./data`, mounted at `/data`) use the same layout:

```text
<data dir>/
├── bw/            # BITWARDENCLI_APPDATA_DIR
├── session        # bw session key (mode 0600)
├── policy.json    # VW_POLICY
├── state/         # optional VW_STATE_DIR
└── audit.log      # optional VW_AUDIT_LOG
```
