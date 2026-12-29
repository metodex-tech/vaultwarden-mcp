# Repository guide for developers and AI-assisted tools

This is the public `vaultwarden-mcp` repository. [CONTRIBUTING.md](CONTRIBUTING.md) is the contribution guide; this file is a client-neutral entry point, not a replacement for it. The same requirements apply to any development tool.

## Start here

- Read [README.md](README.md), [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the relevant documents in [docs/](docs/).
- [Architecture and trust boundaries](docs/security-model.md), [policy](docs/policy.md), [configuration](docs/configuration.md) and [client setup](docs/clients.md) are the public references.
- Keep the actual contribution and its scope observable: a focused branch and PR, concise rationale, tests and documentation. Maintain the current MIT license and real human contributor credit. Do not add AI tools as Git co-authors.
- Keep the core MCP interfaces, default-deny policy and existing client compatibility intact. Do not tie development instructions or product behavior to a specific AI provider.

## Security and testing

- Work using synthetic credentials and fixtures. Never open a real vault, use a real token, session or password, or include secrets, real item identifiers or deployment details in repository files, commit messages, logs or public PRs.
- Prefer the `use_secret` request pattern when a supported, explicitly allowed operation can use a secret without revealing it. Do not bypass policy checks, approval gates or existing deny paths.
- Use the mock CLI for automated verification. Do not run commands against a live deployment or publish a release merely to verify a change.
- Use Node.js 20 or newer (CI covers 20, 22 and 24):

  ```bash
  npm ci
  npm run lint
  npm test
  BW_CLI_PATH=fixtures/mock-bw.js npm run smoke -- vault_status
  ```

- Confirm the changed entry point using the applicable existing test and add a regression test for new behavior, particularly for denial paths. If a test cannot run, say so rather than claiming success.
- Version changes, tag pushes, npm/GHCR publication and MCP Registry publication are deliberate maintainer actions. Never initiate a release without explicit approval.

## Documentation

Use [docs/clients.md](docs/clients.md) for supported clients; `generic` is the provider-neutral configuration format. Keep examples free of authentic secrets. If a change affects the English README, update the corresponding Russian documentation and the Unreleased changelog when applicable.
