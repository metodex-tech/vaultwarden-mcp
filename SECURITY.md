# Security policy

## Supported versions

Only the latest released minor version receives security fixes.

| Version | Supported |
|---|---|
| 0.3.x | ✅ |
| < 0.3 | ❌ |

## Reporting a vulnerability

**Please do not open a public issue.** Report privately through GitHub: **Security → Report a vulnerability** on this repository ([private vulnerability reporting](https://docs.github.com/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).

Include the version, transport (stdio/HTTP), auth mode, a minimal policy and steps to reproduce. Never include real secrets or session keys.

We aim to acknowledge reports within 3 working days and to ship a fix or mitigation for confirmed issues within 30 days, crediting you in the advisory unless you prefer otherwise.

## In scope

Anything that lets an MCP client or a remote party:

- obtain a secret value that the policy does not mark readable (including via `use_secret` responses, errors, redirects, logs or timing);
- use a secret outside its grant (URL, method, expiry, use count, approval);
- bypass HTTP authentication, `VW_ALLOWED_USERS`, the `Host` allowlist, or user isolation in multi-user mode;
- execute commands or read files on the server.

## Out of scope / by design

- A value the policy marks readable (`items`) is, by design, disclosed to the model and the client.
- An allowlisted destination that echoes or stores the secret in a form the masker does not recognize (e.g. hashed or split). Only allowlist endpoints you trust.
- Compromise of the host, the Bitwarden session key file, or the policy file.
- Prompt injection that makes the agent call tools within its grants — that is what approval and tight grants are for.

See the [threat model](README.md#security-model) for details.
