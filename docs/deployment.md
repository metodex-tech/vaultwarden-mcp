# Deployment

Four ways to run `vaultwarden-mcp`, from simplest to most locked-down remote setup. All of them need the same three things:

| What | Where | Notes |
|---|---|---|
| Bitwarden CLI state | `BITWARDENCLI_APPDATA_DIR` | Created by `bw config server` + `bw login --apikey` |
| Session key | `VW_SESSION_FILE` | Output of `bw unlock --raw`; mode `0600`. Re-read on every call — rotate without restarting. |
| Policy | `VW_POLICY` | Default deny. Re-read on every call. See [policy.md](policy.md). |

> The master password is only ever typed into `bw unlock`. The server never sees it.

- [Local stdio (from source or Docker)](#local-stdio)
- [SSH-stdio (remote, no HTTP)](#ssh-stdio)
- [HTTP with docker compose](#http-with-docker-compose)
- [Reverse proxy](#reverse-proxy)
- [Keeping the vault fresh and unlocked](#keeping-the-vault-fresh-and-unlocked)
- [Storing the session key with systemd-creds](#storing-the-session-key-with-systemd-creds)
- [Hardening checklist](#hardening-checklist)

## Local stdio

See the [Quick start](../README.md#quick-start). From a git checkout (`npm ci --omit=dev`), `node src/cli.js init` creates `~/.config/vaultwarden-mcp/{policy.json,bw/}` and prints the exact login/unlock commands for your OS; `node src/cli.js config <client>` prints the client snippet (`--launch node`, the default from a checkout, or `--launch docker` with a locally built `vaultwarden-mcp:local` image).

> The npm package and the GHCR image are not published yet. Afterwards, `--launch npx` (`npx -y @metodex/vaultwarden-mcp serve`) and `--image ghcr.io/metodex-tech/vaultwarden-mcp:latest` work as well.

### Building the image

```bash
git clone https://github.com/metodex-tech/vaultwarden-mcp && cd vaultwarden-mcp
docker build -t vaultwarden-mcp:local .
```

The examples below use that local tag.

### Local Docker

No Node.js or `bw` needed on the host — only Docker. The data dir is mounted at `/data`; the container runs as uid 1000 (`node`). The commands below are for bash; in PowerShell use `` ` `` instead of `\` for line continuation, `New-Item -ItemType Directory -Force` instead of `mkdir -p`, and `"$HOME\.config\vaultwarden-mcp"` instead of `~/...` (the `sh -c '…'` part runs inside the container and stays as is).

```bash
mkdir -p ~/.config/vaultwarden-mcp        # must be writable by uid 1000 on Linux
echo '{"items":{}}' > ~/.config/vaultwarden-mcp/policy.json
docker run --rm -it -v ~/.config/vaultwarden-mcp:/data -e BITWARDENCLI_APPDATA_DIR=/data/bw \
  --entrypoint sh vaultwarden-mcp:local \
  -c 'bw config server https://vault.example.com && bw login --apikey && bw unlock --raw > /data/session'
```

`policy.json` starts as deny-all; see [`examples/policy.example.json`](../examples/policy.example.json) and [policy.md](policy.md). Then print the client snippet — it runs `docker run -i --rm -v <data dir>:/data … vaultwarden-mcp:local` per session:

```bash
docker run --rm vaultwarden-mcp:local config cursor --launch docker --data-dir ~/.config/vaultwarden-mcp
```

Pass the host path to `--data-dir` (on Windows, e.g. `"$HOME\.config\vaultwarden-mcp"`). See [clients.md](clients.md) for other clients.

## SSH-stdio

The MCP client spawns `ssh`, and the server side starts the MCP server over the SSH channel's stdin/stdout. No port is exposed besides SSH, authentication is your SSH key, and every client that supports stdio works.

```mermaid
sequenceDiagram
    participant C as MCP client
    participant S as sshd (vault host)
    participant D as container (sleep infinity)
    C->>S: ssh mcp@vault-host.example.com
    S->>D: forced command: docker exec -i vaultwarden-mcp node /app/src/server.js
    C-->>D: JSON-RPC over stdio
    D->>D: bw (session key from /secrets/session)
```

### 1. Long-running container

```yaml
# /opt/vaultwarden-mcp/docker-compose.yml
services:
  vaultwarden-mcp:
    image: vaultwarden-mcp:local        # built as in "Building the image"
    container_name: vaultwarden-mcp
    entrypoint: ["sleep", "infinity"]
    init: true
    restart: unless-stopped
    network_mode: bridge
    environment:
      VW_SESSION_FILE: /secrets/session
      # VW_POLICY defaults to /policy/allowlist.json
    volumes:
      - ./bw:/bw                         # BITWARDENCLI_APPDATA_DIR=/bw is set in the image
      - ./policy:/policy:ro
      - ./secrets:/secrets:ro
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
```

```bash
cd /opt/vaultwarden-mcp
mkdir -p bw policy secrets && chown 1000:1000 bw && chmod 700 bw secrets
echo '{"items":{}}' > policy/allowlist.json
docker compose up -d
docker exec -it vaultwarden-mcp bw config server https://vault.example.com
docker exec -it vaultwarden-mcp bw login --apikey
docker exec -it vaultwarden-mcp bw unlock --raw > secrets/session && chmod 600 secrets/session
chown 1000:1000 secrets/session
```

### 2. Dedicated SSH user with a forced command

```bash
useradd --system --create-home --shell /bin/sh mcp
usermod -aG docker mcp       # or grant a narrow sudo rule for exactly this docker exec
```

`/home/mcp/.ssh/authorized_keys` — one line per client key:

```text
command="docker exec -i vaultwarden-mcp node /app/src/server.js",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty,no-user-rc ssh-ed25519 AAAA... laptop
```

Whatever the client asks to run, sshd runs only the forced command. Membership in the `docker` group is root-equivalent on that host; if that matters, replace it with a sudoers rule that allows only this exact `docker exec` line.

### 3. Client config

```bash
node src/cli.js config claude-desktop --launch ssh --ssh-target mcp@vault-host.example.com
```

which produces `"command": "ssh", "args": ["-T", "-o", "BatchMode=yes", "mcp@vault-host.example.com"]`.

Notes:

- stderr of the server carries only audit lines; stdout is the MCP channel.
- One SSH connection = one server process. To make `use_secret` `maxUses` counters survive across connections, mount a writable directory and set `VW_STATE_DIR` in the container (e.g. `-e VW_STATE_DIR=/data/state` on `docker run`, or `docker exec -i -e VW_STATE_DIR=/data/state …` in the forced command). Concurrent connections share the file under a lock. Without it, counters reset per connection.
- Each process runs `bw sync` before its first `list_item_metadata` (then at most every `VW_SYNC_INTERVAL` seconds). If a host cron job already syncs, add `-e VW_SYNC_INTERVAL=0` to the forced command to skip it; reading an item that is not in the cache still triggers one sync.
- `/app/src/server.js` is a stable entry point and will be kept.

## HTTP with docker compose

The repository's [`docker-compose.yml`](../docker-compose.yml) runs `serve --http` on `127.0.0.1:3000` with a read-only root filesystem and everything under `./data`:

```
data/
├── bw/            # Bitwarden CLI state
├── session        # bw session key (0600)
├── policy.json
└── audit.log
```

1. `cp .env.example .env` and choose an auth mode:
   - **token** — `VW_HTTP_TOKEN=$(openssl rand -hex 32)`; clients send `Authorization: Bearer …`.
   - **oidc** — `VW_OIDC_ISSUER`, `VW_OIDC_AUDIENCE`, `VW_PUBLIC_URL`; see [oidc.md](oidc.md). *Experimental:* unit-tested, not yet verified in a production deployment.
2. `mkdir -p data && sudo chown 1000:1000 data` (the image runs as uid 1000).
3. Log in and unlock once (see the comments at the top of `docker-compose.yml`).
4. `docker compose up -d` and check `curl -s http://127.0.0.1:3000/healthz`.

The server refuses to start without auth on a non-loopback address.

## Reverse proxy

Terminate TLS in front of port 3000. Streamable HTTP uses long-lived SSE responses, so disable buffering.

**Caddy**

```caddyfile
vault-mcp.example.com {
    reverse_proxy 127.0.0.1:3000 {
        flush_interval -1
    }
}
```

**nginx**

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

`VW_PUBLIC_URL` must be the external URL (`https://vault-mcp.example.com`); its host is added to the `Host` allowlist automatically. Add more with `VW_ALLOWED_HOSTS`.

## Keeping the vault fresh and unlocked

`bw` serves from its local cache. The server runs `bw sync` itself: on `list_item_metadata` if the last sync is older than `VW_SYNC_INTERVAL` seconds (default 300), and once more when an item id is not found in the cache (at most every 30 s). A failed sync is ignored and the cache is used. `VW_SYNC_INTERVAL=0` turns this off entirely.

You can also sync from outside, e.g. cron on the host:

```cron
*/15 * * * * docker exec vaultwarden-mcp sh -c 'BW_SESSION=$(cat /secrets/session) bw sync' >/dev/null 2>&1
```

(For the compose HTTP setup use `/data/session`.)

The session key stays valid until `bw lock`/`bw logout` or until the vault's own session expires. If `vault_status` reports `locked`, unlock again and overwrite the session file — no restart needed.

To revoke the agent's access instantly: `bw lock` (or empty the policy file).

## Storing the session key with systemd-creds

If the server runs as a systemd service (without Docker), keep the session key encrypted at rest — bound to the host's TPM2 if available:

```bash
bw unlock --raw | systemd-creds encrypt --name=bw-session - /etc/credstore.encrypted/bw-session
```

```ini
# /etc/systemd/system/vaultwarden-mcp.service
[Service]
LoadCredentialEncrypted=bw-session
Environment=VW_POLICY=/etc/vaultwarden-mcp/policy.json
Environment=BITWARDENCLI_APPDATA_DIR=/var/lib/vaultwarden-mcp/bw
Environment=VW_TRANSPORT=http
EnvironmentFile=/etc/vaultwarden-mcp/env
ExecStart=/usr/bin/node /opt/vaultwarden-mcp/src/cli.js serve
# after the npm package is published: ExecStart=/usr/bin/npx -y @metodex/vaultwarden-mcp serve
DynamicUser=yes
StateDirectory=vaultwarden-mcp
ProtectSystem=strict
NoNewPrivileges=yes
```

When `VW_SESSION_FILE` is not set, the server uses `$CREDENTIALS_DIRECTORY/bw-session` automatically.

## Hardening checklist

- [ ] Policy grants only what the agent needs; prefer `use` grants over `items`.
- [ ] `use` grants have tight URL prefixes, explicit `methods`, and `expiresAt`.
- [ ] `approval: "always"` for anything sensitive (needs a client with elicitation support).
- [ ] Session file `0600`, owned by the server user; policy file not writable by the server.
- [ ] HTTP only behind TLS, with token or OIDC auth; `VW_ALLOWED_USERS` set for OIDC.
- [ ] Audit log shipped somewhere the agent can't modify (`VW_AUDIT_LOG` or container logs).
- [ ] A dedicated Vaultwarden account (or organization collection) containing only agent-relevant items.
