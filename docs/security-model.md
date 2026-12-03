# Security model

**What we protect:** vault contents from an AI agent that is curious, wrong, or prompt-injected; and from anyone who reaches the HTTP endpoint.

The server drives the official [Bitwarden CLI](https://bitwarden.com/help/cli/) (`bw`) with a pre-unlocked session key. The master password never touches the server process: you unlock once, store the session key in a file (or a systemd credential), and the server reads it per call.

## Threats and mitigations

| Threat | Mitigation |
|---|---|
| Prompt injection asks the agent to dump secrets | Default deny; only allowlisted fields; prefer `use_secret`; optional human approval per request. |
| Agent sends a usable secret to an attacker's server | `use_secret` URL prefixes match exact origin + path segment boundary (no `example.com.evil.net`, no `user@host` tricks); HTTPS only; redirects are not followed; the secret may not alter the destination. |
| API echoes the secret back | Response body, status text and `Location` are masked in raw, URL-encoded, base64/base64url and JSON-escaped form. |
| Runaway usage | `maxUses`, `expiresAt`, approval; every call is audited. |
| Secret leaks into logs | Audit records ids, fields, origin/path, results — never values or full URLs with query strings. Errors from outbound requests are replaced with generic messages. |
| Unauthenticated network access | HTTP refuses to start without auth on non-loopback addresses; token compared in constant time; OIDC JWTs validated against JWKS (issuer, audience, expiry, scopes); Host-header allowlist. |
| One user reads another's vault | Per-user directories (session, policy, bw state); MCP sessions are bound to the identity that created them. |
| Stolen session key | Keep it in a `0600` file or systemd credential; the server never sees the master password. Lock the vault (`bw lock`) to revoke instantly. |

## Limitations

Please read before relying on it:

- A field you allow for `get_secret` **is** disclosed to the model and the client provider. Use `use_secret` when possible.
- An allowed API can still be misused within its scope (e.g. `POST` to an allowed endpoint). Scope URL prefixes and methods tightly.
- Masking can't catch every transformation (hashes, partial echoes, encrypted forms).
- Without `VW_STATE_DIR`, `maxUses` counters are in memory and reset when the server process restarts (in SSH-stdio mode, per connection). Set `VW_STATE_DIR` to persist them.
- Whoever controls the host running the server and its session key controls the allowed secrets.
- Approval relies on the MCP client implementing elicitation honestly.
- OIDC / multi-user mode is experimental: covered by unit tests, not yet verified in a production deployment.

See also the [hardening checklist](deployment.md#hardening-checklist). Report vulnerabilities privately — see [SECURITY.md](../SECURITY.md).

## Comparison with `@bitwarden/mcp-server`

| | `vaultwarden-mcp` | [`@bitwarden/mcp-server`](https://github.com/bitwarden/mcp-server) |
|---|---|---|
| Goal | Let agents *use* specific secrets safely | Let agents *manage* the vault (CRUD, org admin) |
| Default access | Deny all, field-level allowlist | Full vault of the unlocked account |
| Use a secret without revealing it | ✅ `use_secret` | ❌ |
| Human approval per request | ✅ elicitation | ❌ |
| Grant TTL / use limits | ✅ | ❌ |
| Remote HTTP with OAuth / multi-user | ✅ (OIDC experimental) | stdio only |
| Write access to the vault | ❌ (by design) | ✅ |

They are complementary: use Bitwarden's server for vault administration, this one for agents that should only consume secrets.
