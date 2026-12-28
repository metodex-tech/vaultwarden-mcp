# Dedicated credential creation (experimental, opt-in)

The default and recommended mode uses a separate, non-admin Bitwarden/Vaultwarden account with access **only** to a dedicated collection. Do not reuse the human's master password. Optional single-account mode is described below. Collection-level permissions vary by server/client version; validate actual permissions with synthetic items before rollout. A collection may permit more than creation at the underlying CLI level; this MCP exposes only one creation tool, not a storage-level create-only guarantee.

This is a separate stdio entry point: `node src/provision-server.js`. No HTTP listener, raw-read, update, delete, arbitrary shell or arbitrary collection selection. Existing MCP server is unchanged. The operator owns the policy and state directory. Restrict these paths and the CLI identity directory/session to the dedicated operating-system account. Never put session keys in Git, command args, shell history or tool output.

Required environment: `VW_PROVISION_POLICY`, `VW_PROVISION_SESSION_FILE`, `VW_PROVISION_APPDATA_DIR`, `VW_PROVISION_STATE_DIR`, optional `VW_PROVISION_AUDIT_LOG`. Absolute paths only. CLI must be authenticated and unlocked as the explicitly configured user; status server URL and user UUID are verified before any write.

### Explicit single-account mode

If the owner chooses one account, set `VW_PROVISION_IDENTITY_MODE=existing-owner` and point `VW_PROVISION_APPDATA_DIR` and `VW_PROVISION_SESSION_FILE` at the **same** existing CLI profile/session as `BITWARDENCLI_APPDATA_DIR` and `VW_SESSION_FILE`. State must be separate. Defaults still refuse identity sharing. No second user, password, API token, or invitation is needed. The CLI identity has its existing broad underlying rights, so collection containment is enforced by the trusted provisioning code and policy, not by Vaultwarden ACLs. Do not expose the runner or mount its profile/session in any agent-accessible workspace. Never change existing read/use grants. Verify the configured owner UUID, target collection, and real acceptance before exposing the separate stdio entry point.

Example policy (synthetic identifiers):

```json
{
  "serverUrl": "https://vault.example.test",
  "userId": "11111111-1111-1111-1111-111111111111",
  "organizationId": "22222222-2222-2222-2222-222222222222",
  "collectionId": "33333333-3333-3333-3333-333333333333",
  "services": {
    "sample-db": {"name":"Lab | Sample DB","username":"sample_app","hiddenFields":["ENCRYPTION_KEY"]}
  }
}
```

Tool call: `provision_secret({"service":"sample-db"})`. The tool generates independent 256-bit hex values by default (an operator may explicitly set a named hidden field to 32 hex characters via `hiddenFieldLengths` when the application requires that format), encodes the item for CLI stdin, validates the returned item and reads it back after sync. Only ID, collection and status are returned. No raw secret in audit or stdout. Encoded values remain sensitive and are not logged. The durable marker plus exclusive per-service directory lock prevent retries from creating duplicate credentials. If create may have succeeded remotely, retry reconciles the exact marked record; absent or conflicting records fail closed. Operator-only reconciliation is needed for a stuck lock or absent item: check the actual vault and stop outstanding workers before removing the marker/lock. Never blindly delete state files.

Before production, run a synthetic isolated Vaultwarden acceptance test: collection containment; no existing identity privileges changed; CLI identity/collection permissions; create, restart, replay, timeout and refusal cases; existing five tools unaffected; approved downstream service can consume its assigned secrets without displaying values. The current tests use a simulated CLI and are not evidence of real Vaultwarden permissions. A separate consumer grant is needed for each downstream service; this entry point does not modify read/use policy.
