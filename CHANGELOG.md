# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Documentation

- Added a provider-neutral repository guide, generic MCP client setup and contribution checks for AI-tool co-author trailers in new PR commits. No runtime changes.

## [0.3.2] - 2026-12-03

### Changed

- Republished from the cleaned-up git history. No functional changes since 0.3.1.

## [0.3.1] - 2026-12-03

### Added

- First release published to npm as `@metodex/vaultwarden-mcp` and listed in the MCP Registry as `io.github.metodex-tech/vaultwarden-mcp`.
- Logo (`docs/assets/logo.png`) and GitHub social preview image (`docs/assets/social-preview.png`); README header with the logo and npm / MCP Registry badges.
- Install and run from a git checkout without npm: `config --launch node` (default when run from a checkout) emits `node <repo>/src/cli.js serve`; `--repo DIR` overrides the checkout path.
- Automatic `bw sync`: before `list_item_metadata` when the last sync is older than `VW_SYNC_INTERVAL` seconds (default 300, `0` disables), and once on a cache miss when reading an item. Sync failures are non-fatal.
- README: "Finding item ids" and "give an agent one API key without revealing it" recipe; note that autopilot clients auto-cancel approval prompts.
- "From scratch" guide for people without a vault or account (`docs/getting-started-from-scratch.md`, RU: `.ru.md`, short section in both READMEs): choosing Bitwarden cloud (US/EU, free plan) or self-hosted Vaultwarden (HTTPS required), creating the account, a test item, the personal API key, and caveats (region, `--apikey` vs. email login, master password still required for unlock, trusted-device accounts unsupported).

### Changed

- README and docs no longer say the npm package is unpublished: the quick start mentions `npm install -g @metodex/vaultwarden-mcp` / `npx -y @metodex/vaultwarden-mcp` as an alternative to the from-source install. The GHCR image is still not public; build it locally.
- `server.json` lists only the npm package for now; the OCI (GHCR) package returns once the image is public.
- `init` started via `npx` prints `npx -y @metodex/vaultwarden-mcp config …` as its next step, and links to the docs on GitHub (the docs are not in the npm package).
- The npm package is renamed to the scoped `@metodex/vaultwarden-mcp` (`npx -y @metodex/vaultwarden-mcp serve` once published); `publishConfig.access` is `public`. The command (`vaultwarden-mcp`), the MCP Registry name (`io.github.metodex-tech/vaultwarden-mcp`) and the image name are unchanged.
- Quickstart and docs use the from-source install and a locally built `vaultwarden-mcp:local` image until the npm package and GHCR image are published. `config --launch docker` and `docker-compose.yml` default to `vaultwarden-mcp:local` (compose: `VW_IMAGE` to override, `build: .`).
- `init` lists ways to find item ids and prints the matching `config` command for how it was started.
- Quick start and `init`: run all login steps in one terminal window and check `bw status` (`serverUrl`) right after `bw config server`, so a missing `BITWARDENCLI_APPDATA_DIR` doesn't silently send the login to bitwarden.com. New troubleshooting rows for `SSO sign-in is required` and `You are not logged in` / `"serverUrl": null`.
- Where to find the personal API key, made explicit in the quick start, the from-scratch guide and `init`: it is only in the web vault opened in a browser (not the browser extension or desktop/mobile apps), *Settings → Security → Keys* (last tab) → *View API key*; RU docs give the Russian UI labels (*Настройки → Безопасность → Ключи → Показать API-ключ*). New troubleshooting row "Can't find View API key". The from-scratch guide now explains what the "web vault" is, what `client_id`/`client_secret` look like and that the master password is required even with SSO; the Russian guide uses Russian UI labels throughout (English in parentheses).
- README (EN/RU) restructured around one numbered quick start with the expected result of each step, a "Troubleshooting" table and a documentation index. Reference material moved to `docs/configuration.md` (environment variables, CLI, data directory), `docs/clients.md` (client snippets, launch modes) and `docs/security-model.md` (threat model, limitations, comparison); local Docker setup moved to `docs/deployment.md#local-docker`.

### Fixed

- Session files written by Windows PowerShell 5.1 (`bw unlock --raw > session`, UTF-16 with BOM) and UTF-8 files with BOM are decoded correctly. `init` now suggests `Set-Content -NoNewline -Encoding ascii` on Windows.
- Windows PowerShell's default execution policy blocks npm's `.ps1` shims (`npm.ps1 cannot be loaded`). The README's Windows steps use `npm.cmd` / `bw.cmd` and a new troubleshooting row explains the error and the `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` alternative; `init` on Windows suggests `npm.cmd`, and `bw.cmd` when an npm-installed `bw.ps1` is on `PATH`.
- Windows: an npm-installed `bw` (`%APPDATA%\npm\bw.cmd`) was not found (`spawn bw ENOENT`), so `init` reported "bw not found" and the server could not reach the vault. `bw` is now resolved once at startup without a shell: `PATH` is searched with `PATHEXT`; an npm `bw.cmd` shim runs its JS entry (`@bitwarden/cli/build/bw.js`) with the current Node; `bw.exe` runs directly; `BW_CLI_PATH` may name an `.exe`, an npm shim or a `.js` file. Errors explain what to install or set. `init` shows the resolved path.
- `policy.json` saved by Windows PowerShell 5.1 (UTF-16) or with a UTF-8 BOM is now read correctly instead of failing to parse.
- README (EN/RU): Windows steps are labelled PowerShell (cmd.exe is not supported) and `init` says so on Windows; new troubleshooting rows for cmd.exe, `&&` / line continuations / `chmod` in PowerShell 5.1, `>` encoding, and Git Bash paths.

## [0.3.0] - 2026-12-02

### Added

- `use_secret` tool: send an HTTPS request with a secret injected server-side (`{{secret}}` placeholder). The value is never returned; responses are masked (raw, URL-encoded, base64, JSON-escaped). Grants per item/field with `allowedUrls`, `methods`, `maxUses`, `expiresAt`.
- Human approval via MCP elicitation (`approval: "always"` per grant, per tool, or `VW_APPROVAL`); fails closed when the client has no elicitation support.
- Streamable HTTP transport (`serve --http`) with bearer-token or OIDC (OAuth 2.1 protected resource, RFC 9728 metadata) authentication, `Host` allowlist and `/healthz`.
- Multi-user mode (`VW_USERS_DIR`): per-user Bitwarden state, session and policy, keyed by OIDC `sub`; `VW_ALLOWED_USERS`. OIDC and multi-user mode are experimental: unit-tested, not yet verified in a production deployment.
- `vaultwarden-mcp` CLI: `serve`, `init` (data dir + deny-all policy + login steps) and `config <client>` snippets for Copilot, Claude Desktop, Claude Code, Cursor, VS Code, Codex and generic clients (npx, docker, ssh, http).
- Session key from `VW_SESSION_FILE` or systemd credential `bw-session`, re-read on every call.
- Optional audit file `VW_AUDIT_LOG`.
- Optional persistent `maxUses` counters (`VW_STATE_DIR`): shared across processes under a file lock, atomic writes, per user in multi-user mode.
- npm package metadata, `server.json` for the MCP Registry, multi-arch Docker image, `docker-compose.yml`, CI and release workflows.
- Documentation: README (EN/RU), deployment, policy and OIDC guides, security policy, contributing guide.

### Changed

- Policy file format extended with `approval` and `use`; existing `{"items": …}` allowlists keep working unchanged.
- License: MIT.
- `config` prints a portable `<DATA_DIR>` placeholder instead of a path derived from the current HOME (pass `--data-dir` for a real path); `init` is unchanged.

### Fixed

- `maxUses` race: concurrent `use_secret` calls could exceed the limit; a use is now reserved synchronously and released if nothing is sent.
- CLI fatal errors always show the error message (stack only with `VW_DEBUG`); `EADDRINUSE` and other listen errors explain how to pick another port (`VW_HTTP_PORT`).
- Approval prompt: the easy-to-miss `approve` checkbox (default `false`) is replaced by a required `decision` choice (`Approve once` / `Deny`, no default) with a hint in the message. Refusals now say why: `approval_declined` (deny/decline/cancel) or `approval_unavailable` (no elicitation, timeout, client error), in both the tool error and the audit log. These replace `approval_rejected`.
- Docker image: pre-create `/bw` (default `BITWARDENCLI_APPDATA_DIR`) and `/data` owned by uid 1000, so `bw` works without a mounted volume (previously `EACCES: mkdir '/bw'`).

### Compatibility

- `vault_status`, `list_item_metadata` and `get_secret` keep their names, arguments and results.
- `node /app/src/server.js` remains a stable stdio entry point for SSH forced-command deployments.

## [0.2.0]

### Added

- `get_secret(id, field)` gated by a default-deny allowlist (`{"items": {"<uuid>": [fields]}}`) re-read on every call.
- Audit JSON lines on stderr without secret values.
- Docker image for SSH-stdio deployment.

## [0.1.0]

- Proof of concept: `vault_status` and `list_item_metadata` over stdio.
