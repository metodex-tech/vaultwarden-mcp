# OIDC, remote connectors and multi-user

> [!WARNING]
> **Experimental.** OIDC authentication and multi-user mode are covered by unit tests but have not yet been verified in a production deployment. Please report issues; for production prefer the static bearer token (`VW_AUTH=token`) or stdio/SSH.

With `VW_AUTH=oidc` the HTTP server is an OAuth 2.1 **protected resource** as defined by the MCP authorization spec. It accepts access tokens (JWTs) issued by your OpenID Connect provider and advertises that provider to clients. Hosted assistants (ChatGPT, Claude.ai) can then connect, send the user through your provider's login, and call the server with a token. The server itself never handles passwords or client secrets.

```mermaid
sequenceDiagram
    participant C as MCP client / connector
    participant M as vaultwarden-mcp
    participant I as OIDC provider (e.g. Authentik)
    C->>M: POST /mcp (no token)
    M-->>C: 401 + WWW-Authenticate: resource_metadata=…
    C->>M: GET /.well-known/oauth-protected-resource/mcp
    M-->>C: { authorization_servers: [issuer] }
    C->>I: OAuth authorization code + PKCE (user logs in)
    I-->>C: access token (JWT, aud = VW_OIDC_AUDIENCE)
    C->>M: POST /mcp, Authorization: Bearer …
    M->>I: JWKS (cached)
    M-->>C: MCP response (as user = sub)
```

## Configuration

| Variable | Required | Description |
|---|---|---|
| `VW_OIDC_ISSUER` | yes | Issuer URL. `<issuer>/.well-known/openid-configuration` must be reachable from the server. Setting it implies `VW_AUTH=oidc`. |
| `VW_OIDC_AUDIENCE` | yes | Expected `aud` claim of access tokens — usually the OAuth client id. |
| `VW_PUBLIC_URL` | yes | External base URL, e.g. `https://vault-mcp.example.com`. Used for the protected-resource metadata and the `Host` allowlist. |
| `VW_OIDC_REQUIRED_SCOPES` | no | Comma-separated scopes every token must carry (`scope` or `scp` claim). |
| `VW_ALLOWED_USERS` | no | Comma-separated `sub`, `email` or `preferred_username` values. Empty means any user with a valid token (still subject to `VW_USERS_DIR`). |
| `VW_USERS_DIR` | no | Enables multi-user mode (below). |

Tokens are verified locally: signature against the issuer's JWKS, `iss`, `aud`, expiry, and the presence of `sub` and `exp`. Opaque (non-JWT) access tokens are not supported.

Endpoints:

- `POST|GET|DELETE /mcp` — Streamable HTTP MCP endpoint (bearer token required)
- `GET /.well-known/oauth-protected-resource` and `…/mcp` — RFC 9728 metadata
- `GET /healthz` — unauthenticated liveness check (`{"status":"ok","version":…}`)

## Authentik example

1. **Applications → Providers → Create → OAuth2/OpenID Provider**
   - Client type: *Public* for clients doing PKCE without a secret, or *Confidential* if the connector asks for a client secret.
   - Redirect URIs: the ones your client tells you (see below). Use *strict* matching.
   - Signing key: any RSA/EC certificate (tokens must be JWTs signed with it).
   - Scopes: `openid`, `profile`, `email` (and `offline_access` if the client should refresh).
   - Subject mode: *Based on the User's hashed ID* or *username* — this becomes the directory name in multi-user mode.
2. **Applications → Create** with slug `vaultwarden-mcp`, bound to the provider. Restrict access with a group policy binding.
3. Configure the server:

   ```dotenv
   VW_OIDC_ISSUER=https://auth.example.com/application/o/vaultwarden-mcp/
   VW_OIDC_AUDIENCE=<client id of the provider>
   VW_PUBLIC_URL=https://vault-mcp.example.com
   ```

Keycloak, Auth0, Zitadel, Okta, Entra ID and similar work the same way. The provider must issue JWT access tokens whose `aud` contains `VW_OIDC_AUDIENCE`; with some providers you have to configure an API/resource or an audience mapper for that.

## Connecting clients

- **Claude.ai / Claude Desktop (custom connector)** — *Settings → Connectors → Add custom connector*, URL `https://vault-mcp.example.com/mcp`. Under advanced settings, enter the client id (and secret, for a confidential client). Allow Claude's callback URL (shown in its docs, e.g. `https://claude.ai/api/mcp/auth_callback`) as a redirect URI.
- **ChatGPT (developer mode connector)** — add the connector with the same URL and OAuth; add the redirect URI ChatGPT displays to the provider.
- **VS Code, Cursor and other clients with built-in OAuth** — `vaultwarden-mcp config vscode --launch http --url https://vault-mcp.example.com/mcp --auth oauth`.
- **stdio-only clients** — bridge with [`mcp-remote`](https://www.npmjs.com/package/mcp-remote): `npx -y mcp-remote https://vault-mcp.example.com/mcp`. It runs the browser login locally; register `http://localhost:<port>/oauth/callback` (the port it prints) as a redirect URI.

Clients that do not support dynamic client registration need the client id entered manually; the server does not proxy registration.

> Remote AI services see everything a tool returns. Prefer `use_secret` grants and `approval: "always"` for connectors; approval prompts need a client with MCP elicitation support, otherwise the call is rejected.

## Multi-user mode

Set `VW_USERS_DIR=/data/users`. Each authenticated user gets an isolated vault, session and policy:

```
/data/users/
└── <user-dir>/
    ├── bw/            # that user's Bitwarden CLI state
    ├── session        # that user's session key
    └── policy.json    # that user's policy
```

`<user-dir>` is the token's `sub` if it matches `[A-Za-z0-9._-]{1,128}`, otherwise `u-` + the first 32 hex characters of `sha256(sub)`. Compute it with:

```bash
docker compose exec vaultwarden-mcp node -e \
  'import("/app/src/http.js").then(m => console.log(m.userDirName(process.argv[1])))' '<sub>'
```

Users without a directory get `403 This user has no vault provisioned` — provisioning is an explicit admin action. To provision a user:

```bash
U=/data/users/<user-dir>
docker compose exec vaultwarden-mcp sh -c "mkdir -p $U/bw && echo '{\"items\":{}}' > $U/policy.json"
docker compose exec -e BITWARDENCLI_APPDATA_DIR=$U/bw -it vaultwarden-mcp bw config server https://vault.example.com
docker compose exec -e BITWARDENCLI_APPDATA_DIR=$U/bw -it vaultwarden-mcp bw login --apikey
docker compose exec -e BITWARDENCLI_APPDATA_DIR=$U/bw -it vaultwarden-mcp sh -c "bw unlock --raw > $U/session && chmod 600 $U/session"
```

Each user should log in with their own Vaultwarden account (the user types their own API key and master password). Audit lines carry `"user": "<sub>"`. MCP sessions are bound to the user who created them; idle sessions are dropped after `VW_SESSION_IDLE_SECONDS` (default 1800).

Multi-user mode also works with `VW_AUTH=token`; all requests then map to the user directory `default`.

## Troubleshooting

| Symptom | Check |
|---|---|
| `OIDC discovery failed` at startup | The server can reach `<VW_OIDC_ISSUER>/.well-known/openid-configuration` |
| `401 invalid_token` | The access token is a JWT, its `aud` contains `VW_OIDC_AUDIENCE`, its `iss` equals the discovered issuer, and clocks are in sync (decode the token locally, never paste it into online tools) |
| `403 insufficient_scope` | Token's `scope` contains every `VW_OIDC_REQUIRED_SCOPES` entry |
| `403 not allowed to use this server` | `VW_ALLOWED_USERS` contains the user's `sub`, email or username |
| `403 Invalid Host` | `VW_PUBLIC_URL` host matches the URL the client uses, or add it to `VW_ALLOWED_HOSTS` |
