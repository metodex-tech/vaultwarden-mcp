# Connecting clients

The easiest way is to let the CLI print the snippet:

```bash
node src/cli.js config <client> --data-dir <data dir from init>
```

Use `generic` for any compatible client using the common `mcpServers` JSON format. Client-specific adapters are `copilot`, `claude-desktop`, `claude-code`, `cursor`, `vscode`, and `codex`; the output says which file to put it in. The server uses MCP stdio or Streamable HTTP, not a particular model provider.

| `--launch` | The client runs | Use when |
|---|---|---|
| `node` (default from a checkout) | `node <checkout>/src/cli.js serve` | Installed from source. Keep the checkout in place or pass `--repo DIR` |
| `docker` | `docker run -i --rm … vaultwarden-mcp:local` | `bw` should live in a container. `--image` selects another tag |
| `ssh` | `ssh -T -o BatchMode=yes <target>` | Server on another host, see [deployment.md#ssh-stdio](deployment.md#ssh-stdio). Needs `--ssh-target user@host` |
| `http` | — (connects to `--url`) | Remote HTTP server; `--auth token` (default) or `--auth oauth` |
| `npx` | `npx -y @metodex/vaultwarden-mcp serve` | npm package `@metodex/vaultwarden-mcp` |

Other options: `--name` (server name in the client config, default `vaultwarden`). The examples below use `/path/to/vaultwarden-mcp` for your checkout and `~/.config/vaultwarden-mcp` for the data dir; replace both with your paths (on Windows, use `C:\\Users\\you\\...` with doubled backslashes in JSON). PowerShell's execution policy doesn't affect these configs — clients start the command directly; only commands you type in PowerShell need `npm.cmd` / `npx.cmd` / `bw.cmd`.

## Claude Desktop / Cursor / Copilot CLI

JSON `mcpServers` format. Files: Claude Desktop — `claude_desktop_config.json` (*Settings → Developer → Edit Config*); Cursor — `~/.cursor/mcp.json`; Copilot CLI — `~/.copilot/mcp-config.json`.

```json
{
  "mcpServers": {
    "vaultwarden": {
      "command": "node",
      "args": ["/path/to/vaultwarden-mcp/src/cli.js", "serve"],
      "env": {
        "VW_POLICY": "/home/you/.config/vaultwarden-mcp/policy.json",
        "VW_SESSION_FILE": "/home/you/.config/vaultwarden-mcp/session",
        "BITWARDENCLI_APPDATA_DIR": "/home/you/.config/vaultwarden-mcp/bw"
      }
    }
  }
}
```

## Claude Code

```bash
claude mcp add vaultwarden \
  -e VW_POLICY=$HOME/.config/vaultwarden-mcp/policy.json \
  -e VW_SESSION_FILE=$HOME/.config/vaultwarden-mcp/session \
  -e BITWARDENCLI_APPDATA_DIR=$HOME/.config/vaultwarden-mcp/bw \
  -- node /path/to/vaultwarden-mcp/src/cli.js serve
```

This is bash. In PowerShell, put it on one line (or end lines with `` ` `` instead of `\`), write paths as `"$HOME\.config\vaultwarden-mcp\policy.json"`, and if `claude` is blocked by the execution policy, call `claude.cmd`.

## VS Code

`.vscode/mcp.json` (workspace) or the user-level MCP configuration:

```json
{
  "servers": {
    "vaultwarden": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/vaultwarden-mcp/src/cli.js", "serve"],
      "env": {
        "VW_POLICY": "${userHome}/.config/vaultwarden-mcp/policy.json",
        "VW_SESSION_FILE": "${userHome}/.config/vaultwarden-mcp/session",
        "BITWARDENCLI_APPDATA_DIR": "${userHome}/.config/vaultwarden-mcp/bw"
      }
    }
  }
}
```

## Docker launch

`config <client> --launch docker --data-dir ~/.config/vaultwarden-mcp` produces:

```json
{
  "mcpServers": {
    "vaultwarden": {
      "command": "docker",
      "args": ["run", "-i", "--rm",
               "-v", "/home/you/.config/vaultwarden-mcp:/data",
               "-e", "VW_POLICY=/data/policy.json",
               "-e", "VW_SESSION_FILE=/data/session",
               "-e", "BITWARDENCLI_APPDATA_DIR=/data/bw",
               "vaultwarden-mcp:local"]
    }
  }
}
```

Build the image first: `docker build -t vaultwarden-mcp:local .` (see [deployment.md](deployment.md#building-the-image)).

## Remote HTTP server

Any client with Streamable HTTP support:

```json
{
  "mcpServers": {
    "vaultwarden": {
      "type": "http",
      "url": "https://vault-mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer <VW_HTTP_TOKEN>" }
    }
  }
}
```

- With OIDC (`--auth oauth`, experimental) omit the header: the client discovers the authorization server from `/.well-known/oauth-protected-resource` and runs the OAuth flow. See [oidc.md](oidc.md).
- **ChatGPT** and **Claude.ai**: add a custom connector with the URL `https://vault-mcp.example.com/mcp` (needs OIDC).
- Clients that only speak stdio can use [`mcp-remote`](https://www.npmjs.com/package/mcp-remote).

## After changing the config

Most clients read MCP configuration only at startup — restart the client (or use its "reload MCP servers" command). The same applies after the server's container is recreated with `--launch ssh`: the old stdio channel is gone, so reconnect.
