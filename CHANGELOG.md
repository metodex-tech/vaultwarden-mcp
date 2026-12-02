# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Docker image: pre-create `/bw` (default `BITWARDENCLI_APPDATA_DIR`) and `/data` owned by uid 1000, so `bw` works without a mounted volume (previously `EACCES: mkdir '/bw'`).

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
