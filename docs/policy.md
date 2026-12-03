# Policy reference

The policy is a JSON file that decides what an agent may read and use. It is the only thing standing between the model and your vault, so it is **default deny** and **fails closed**:

- Missing file → empty policy → everything denied.
- Unreadable or invalid JSON → every gated call fails with `policy_error`.
- Unknown approval value → treated as `"always"`.

The file is re-read on every tool call — edits take effect immediately, without a restart. Location: `VW_POLICY` (default `/policy/allowlist.json`; in multi-user mode `<VW_USERS_DIR>/<user>/policy.json`).

## Schema

```jsonc
{
  // Optional. Per-tool default approval: "never" | "always". Falls back to VW_APPROVAL.
  "approval": { "get_secret": "never", "use_secret": "never" },

  // get_secret: item id → list of readable fields.
  "items": {
    "<item-uuid>": ["username", "password", "field:API region"]
  },

  // use_secret: item id → field → grant.
  "use": {
    "<item-uuid>": {
      "<field>": {
        "http": {
          "allowedUrls": ["https://api.example.com/v1/"],   // required
          "methods": ["GET", "POST"],                         // default: all supported
          "allowInsecureHttp": false                          // default: false (https only)
        },
        "maxUses": 100,                                       // optional
        "expiresAt": "2026-12-31T23:59:59Z",                  // optional, ISO 8601
        "approval": "always"                                  // optional, overrides approval.use_secret
      }
    }
  }
}
```

(The real file is plain JSON — no comments. Unknown top-level keys such as `$comment` are ignored.)

### Fields

| Field | Source in the Bitwarden item |
|---|---|
| `username`, `password`, `totp` | Login fields (`totp` is the seed/URI, not a current code) |
| `notes` | Item notes |
| `sshPrivateKey`, `sshPublicKey` | SSH key items |
| `field:<name>` | Custom field with that exact name (must be unique within the item) |

Find item ids with the `list_item_metadata` tool, `bw list items --search <name> | jq '.[] | {id, name}'`, or the `itemId=` parameter in the web vault URL of the item. Items created after the server started appear after the next `bw sync`, which the server runs automatically (`VW_SYNC_INTERVAL`, default 300 s).

## `items` — readable fields

`get_secret(id, field)` returns the value only if `field` is listed under `items[id]`. **A readable value is disclosed to the model** (and to whoever operates the model and the client). Use this for values the agent genuinely needs to see — e.g. a username or a non-sensitive config value — and prefer `use` for credentials.

## `use` — usable-but-not-readable fields

`use_secret(id, field, request)` lets the agent make one HTTP request with the secret substituted for the placeholder `{{secret}}`:

```json
{
  "id": "<item-uuid>",
  "field": "password",
  "request": {
    "method": "POST",
    "url": "https://api.example.com/v1/deployments",
    "headers": { "Authorization": "Bearer {{secret}}", "Content-Type": "application/json" },
    "body": "{\"ref\":\"main\"}"
  }
}
```

The `use` grant is independent of `items`: a field can be usable without being readable (recommended).

Checks, in order — the first failure ends the call and is audited:

1. `id`/`field` syntax, request shape (method, URL ≤ 8 KiB, header names, body ≤ 1 MiB string, no body on `GET`/`HEAD`).
2. A grant exists for `use[id][field]`.
3. `expiresAt` is in the future (an unparseable date counts as expired).
4. `maxUses` not exhausted (a non-integer or negative value counts as exhausted).
5. Method is in `http.methods`.
6. URL is `https://` (or `http://` with `allowInsecureHttp: true`).
7. URL matches an `allowedUrls` prefix: **same origin** (scheme, host, port) and the path equals the prefix or continues after a `/` boundary. `https://api.example.com/v1` matches `/v1` and `/v1/users`, not `/v10`. URLs with `user:pass@` never match. A prefix with path `/` allows the whole origin.
8. `{{secret}}` appears in the URL, a header, or the body.
9. Approval, if required (see below).
10. After substitution (URL-encoded in the URL, raw in headers and body) the URL must still match the same origin and prefix.

Then the request is sent with redirects **not** followed (a `3xx` is returned with its masked `Location`), a 15 s timeout, and the response is read up to 32 KiB. Every representation of the secret — raw, URL-encoded (`%20` and `+`), base64, unpadded base64, base64url, JSON-escaped — is replaced with `[REDACTED]` in the body, status text and `Location`.

`host`, `content-length`, `connection` and `transfer-encoding` headers cannot be set.

### Limits

- `expiresAt` — absolute expiry; use it for temporary grants.
- `maxUses` — a use is reserved atomically before the vault lookup and approval, so parallel calls cannot exceed the limit. The reservation is given back if the call fails before the request is sent (vault error, approval rejected, destination check); once the request has been sent, the use counts even if it fails.

### Use counters

By default counters are kept **in memory per server process**: a restart (or, in SSH-stdio mode, a new connection) resets them. Set `VW_STATE_DIR` to persist them:

- Single vault: `$VW_STATE_DIR/use-counts.json`. Multi-user HTTP mode: `$VW_STATE_DIR/users/<user>/use-counts.json`.
- Every check-and-reserve re-reads the file under a lock (`use-counts.json.lock`), and writes go to a temp file followed by an atomic rename, so several processes (e.g. parallel SSH connections) share one limit.
- The file holds only item IDs, field names and counts — no secret values. It is created with mode `0600`.
- A corrupt or unreadable file fails closed (`state_error`), it is never silently reset.
- To reset a grant, edit or delete its entry in the file (or give the grant a new `maxUses`). Counters are keyed by item ID and field, not by the rule, so raising `maxUses` keeps the uses already spent.

## Approval

`"always"` makes the server ask the human through **MCP elicitation** before revealing (`get_secret`) or using (`use_secret`) a secret. The prompt shows the tool, item name, field, and — for `use_secret` — the method and URL without query string.

Precedence, most specific first:

1. `use[id][field].approval` (use_secret only)
2. `approval.get_secret` / `approval.use_secret`
3. `VW_APPROVAL` environment variable (default `never`)

The prompt has one required choice, **Decision**: `Approve once` or `Deny`, with no default. The request is approved only if the user picks `Approve once` **and** presses Accept. Everything else is a refusal:

| What happened | Error / audit result |
|---|---|
| User chose `Deny`, pressed Decline or Cancel, or sent an incomplete answer | `approval_declined` |
| Client has no elicitation support, the prompt timed out (120 s), or the client failed | `approval_unavailable` |

Approval happens after policy checks and after the vault lookup, so the user is never asked about requests the policy would reject.

> **Autopilot / unattended modes.** Agent clients running without a human (for example, autopilot modes) usually cancel elicitation requests automatically. In those modes `approval: "always"` effectively blocks the secret: every call fails with `approval_declined`. That is intended, because nobody approved it. If an unattended agent needs a secret, grant it through a narrow `use` rule with `allowedUrls`, `maxUses` and `expiresAt` instead of approval.

## Error codes

| Code | Meaning |
|---|---|
| `not_allowed` | No grant, or method/URL not allowed |
| `grant_expired`, `grant_exhausted` | `expiresAt` passed / `maxUses` used up |
| `state_error` | `VW_STATE_DIR` counter file could not be read or written |
| `approval_declined` | Approval required; the user denied, declined or cancelled |
| `approval_unavailable` | Approval required, but the client could not ask (no elicitation, timeout, error) |
| `invalid_request` | Bad id/field/request, or missing `{{secret}}` |
| `policy_error` | Policy file unreadable or invalid |
| `vault_locked`, `not_found` … | Vault-side errors |
| `request_failed` | Network error or timeout (details withheld: they could contain the secret) |

## Audit log

Each gated call writes one JSON line to stderr and, if set, appends it to `VW_AUDIT_LOG` (`user` is present in HTTP multi-user/OIDC mode):

```json
{"ts":"2026-05-01T10:00:00.000Z","tool":"use_secret","id":"2b1e…","field":"password","method":"POST","origin":"https://api.example.com","path":"/v1/deployments","result":"used","status":201,"user":"alice"}
```

Values, query strings, headers and bodies are never logged.

## Example

See [`examples/policy.example.json`](../examples/policy.example.json).
