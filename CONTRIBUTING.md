# Contributing

Thanks for helping! Bug reports, docs fixes, client config recipes and code are all welcome.

For a provider-neutral development entry point, including AI-assisted workflows, see [AGENTS.md](AGENTS.md). Use the same tests and security rules regardless of development tool.

## Ground rules

- **Security first.** This server stands between AI agents and a password vault. Any change that could reveal a secret value (in a tool result, error message, log line, or audit entry), weaken default-deny, or make a check fail open will not be merged. When in doubt, fail closed.
- **Never paste real secrets, session keys, vault URLs or item ids** in issues, PRs, tests or fixtures. Use `example.com` and made-up UUIDs.
- Security vulnerabilities go through [private reporting](SECURITY.md), not public issues.
- Keep the existing tool interfaces (`vault_status`, `list_item_metadata`, `get_secret`) backward compatible.

## Development

Requirements: Node.js 20+ (CI tests 20, 22, 24). No Bitwarden account is needed — tests use a mock CLI in [`fixtures/mock-bw.js`](fixtures/mock-bw.js).

```bash
npm ci
npm run lint
npm test
BW_CLI_PATH=fixtures/mock-bw.js npm run smoke -- vault_status
```

Layout:

| Path | Purpose |
|---|---|
| `src/cli.js` | CLI entry (`serve`, `init`, `config`) |
| `src/server.js`, `src/stdio.js` | stdio transport (stable entry for SSH-stdio) |
| `src/http.js` | Streamable HTTP transport, token/OIDC auth, multi-user |
| `src/mcp.js` | Tool definitions and elicitation approval |
| `src/vault.js` | `bw` CLI wrapper, `get_secret` gate |
| `src/use-secret.js` | `use_secret`: grant checks, injection, masking |
| `src/policy.js` | Policy loading, URL matching, approval precedence |
| `src/config.js`, `src/runtime.js`, `src/audit.js` | Env config, per-user runtime wiring, audit sink |
| `src/client-config.js` | Client config snippets |
| `test/` | `node --test` suites |

## Pull requests

1. Open an issue first for larger changes, so we can agree on the approach.
2. Add tests for new behavior — especially for every new denial path.
3. Update docs (`README.md`, `docs/`) and `CHANGELOG.md` under *Unreleased*. If you change the English README, mention it in the PR so `README.ru.md` can be updated too.
4. `npm run lint && npm test` must pass.
5. Use [Conventional Commits](https://www.conventionalcommits.org/) style messages (`feat:`, `fix:`, `docs:` …).
6. Preserve genuine human authorship and co-authorship. AI tool names are not Git co-author identities; a PR check detects recognized AI co-author trailers in new commits. This does not rewrite existing commits or remove contributor credit.

## Releasing (maintainers)

1. Bump `version` in `package.json` **and** `server.json` (CI checks they match), move *Unreleased* in `CHANGELOG.md` to the new version.
2. Tag `vX.Y.Z` and push. The release workflow builds and pushes `ghcr.io/metodex-tech/vaultwarden-mcp`, and — when the repository variables `PUBLISH_NPM` / `PUBLISH_MCP_REGISTRY` are `true` — publishes to npm (secret `NPM_TOKEN`) and the MCP Registry. The npm package is scoped (`@metodex/vaultwarden-mcp`): the `@metodex` npm organization must exist and `NPM_TOKEN` must be allowed to publish to it; the workflow runs `npm publish --provenance --access public`.
3. `server.json` currently lists only the npm package. The GHCR image is private, and the MCP Registry rejects packages it cannot pull, so the OCI entry (`"registryType": "oci"`, `"identifier": "ghcr.io/metodex-tech/vaultwarden-mcp:X.Y.Z"`) is left out. Add it back once the image is public. The CI version check also covers OCI tags.
4. GitHub's social preview is not set from the repository: upload `docs/assets/social-preview.png` (1280×640) under *Settings → General → Social preview*.

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
