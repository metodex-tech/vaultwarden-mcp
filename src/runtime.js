import { join } from "node:path";
import { createAuditSink } from "./audit.js";
import { createPolicyLoader } from "./policy.js";
import { createUseCounter } from "./use-counter.js";
import { createSecretUser } from "./use-secret.js";
import { createCliRunner, createVaultService } from "./vault.js";

/**
 * Everything one vault identity needs: a CLI runner bound to its session/appdata,
 * its policy file, and an audit sink tagged with who is acting.
 */
export function createRuntime(config, {
  policyPath = config.policyPath,
  sessionFile = config.sessionFile,
  appDataDir,
  auditContext = {},
  stateFile = config.stateDir ? join(config.stateDir, "use-counts.json") : undefined,
  fetchImpl,
} = {}) {
  const audit = createAuditSink({ file: config.auditLog, context: auditContext });
  const runCommand = createCliRunner({ executable: config.bwCli, sessionFile, appDataDir });
  const loadPolicy = createPolicyLoader(policyPath);
  const vault = createVaultService(runCommand, {
    loadAllowlist: loadPolicy,
    audit,
    defaultApproval: config.approval,
    ...(config.syncIntervalMs !== undefined ? { syncIntervalMs: config.syncIntervalMs } : {}),
  });
  const secretUser = createSecretUser({
    vault,
    loadPolicy,
    audit,
    defaultApproval: config.approval,
    counter: createUseCounter({ file: stateFile }),
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  return { vault, secretUser, audit };
}
