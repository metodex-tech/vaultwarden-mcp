import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rmdir, open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { VaultError, ITEM_ID_PATTERN } from "./vault.js";

const id = z.string().regex(ITEM_ID_PATTERN);
export const serviceId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const fieldName = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/);
const profileSchema = z.strictObject({
  name: z.string().min(1).max(120),
  username: z.string().min(1).max(120),
  hiddenFields: z.array(fieldName).max(8).default([]),
  hiddenFieldLengths: z.record(fieldName, z.union([z.literal(32), z.literal(64)])).default({}),
});
const schema = z.strictObject({
  serverUrl: z.url().refine(s => {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash && u.pathname === "/";
  }),
  userId: id,
  organizationId: id,
  collectionId: id,
  services: z.record(serviceId, profileSchema),
});

const fail = (code, message) => new VaultError(code, message);
const parse = s => {
  try { return JSON.parse(s); }
  catch { throw fail("invalid_cli_response", "Unexpected vault response."); }
};
export function validateProvisionPolicy(value) {
  const p = schema.safeParse(value);
  if (!p.success) throw fail("policy_error", "Invalid provisioning policy.");
  const policy = p.data;
  const profiles = Object.values(policy.services);
  if (new Set(profiles.map(x => x.name)).size !== profiles.length ||
      profiles.some(x => new Set(x.hiddenFields).size !== x.hiddenFields.length ||
        Object.keys(x.hiddenFieldLengths).some(k => !x.hiddenFields.includes(k)))) {
    throw fail("policy_error", "Duplicate credential name or field.");
  }
  return policy;
}
const normalized = s => typeof s === "string" ? s.replace(/\/$/, "") : "";
const secret = (length = 64) => randomBytes(length / 2).toString("hex");
const validSecret = (value, length = 64) => typeof value === "string" && value.length === length && /^[a-f0-9]+$/.test(value);

export function createProvisioner({ runCommand, loadPolicy, stateDir, audit = () => {} }) {
  // A trusted operator provisions and protects stateDir. No path comes from the agent.
  return async function provision(service) {
    let lock;
    let acquired = false;
    const record = result => audit({ tool: "provision_secret", ...(serviceId.safeParse(service).success ? { service } : {}), result });
    try {
      if (!serviceId.safeParse(service).success) throw fail("denied", "Unknown service.");
      const p = validateProvisionPolicy(await loadPolicy());
      const spec = Object.hasOwn(p.services, service) ? p.services[service] : undefined;
      if (!spec) throw fail("denied", "Service is not configured for provisioning.");
      lock = join(stateDir, service + ".lock");
      try { await mkdir(lock, { mode: 0o700 }); acquired = true; }
      catch { throw fail("locked", "Provisioning is busy or needs operator reconciliation."); }

      const status = parse(await runCommand(["status"]));
      if (status.status !== "unlocked" || status.userId !== p.userId ||
          normalized(status.serverUrl) !== normalized(p.serverUrl)) {
        throw fail("identity_mismatch", "Dedicated vault identity is not available.");
      }

      // A fresh sync is mandatory: a stale list cannot establish absence.
      await runCommand(["sync"]);
      const collections = parse(await runCommand(["list", "collections", "--organizationid", p.organizationId, "--raw"]));
      if (!Array.isArray(collections) || collections.filter(c => c?.id === p.collectionId &&
          c.organizationId === p.organizationId).length !== 1) {
        throw fail("collection_mismatch", "Configured vault collection is not verified.");
      }
      const list = parse(await runCommand(["list", "items", "--search", spec.name, "--collectionid", p.collectionId, "--raw"]));
      if (!Array.isArray(list)) throw fail("invalid_cli_response", "Unexpected vault list.");
      const markerFile = join(stateDir, service + ".json");
      let marker;
      try {
        const stored = parse(await readFile(markerFile, "utf8"));
        if (!id.safeParse(stored.marker).success || stored.name !== spec.name ||
            stored.organizationId !== p.organizationId || stored.collectionId !== p.collectionId) {
          throw fail("state_error", "Provisioning state does not match the configured service.");
        }
        marker = stored.marker;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }

      const matches = list.filter(x => x?.name === spec.name);
      const check = (item, expectedId, expectedSecrets) => {
        if (!id.safeParse(item?.id).success || (expectedId && item.id !== expectedId) ||
            item.type !== 1 || item.name !== spec.name || item.organizationId !== p.organizationId ||
            !Array.isArray(item.collectionIds) || item.collectionIds.length !== 1 ||
            item.collectionIds[0] !== p.collectionId || item.notes !== "MCP provisioning: " + marker ||
            item.login?.username !== spec.username || !validSecret(item.login?.password) ||
            (item.fields ?? []).length !== spec.hiddenFields.length ||
            spec.hiddenFields.some(name => {
              const f = (item.fields ?? []).filter(x => x?.name === name && x.type === 1);
              return f.length !== 1 || !validSecret(f[0].value, spec.hiddenFieldLengths[name] ?? 64) ||
                (expectedSecrets && f[0].value !== expectedSecrets.fields.find(e => e.name === name).value);
            }) || (expectedSecrets && item.login.password !== expectedSecrets.login.password)) {
          throw fail("verify_failed", "Vault item did not match the configured credential.");
        }
      };
      if (matches.length > 1) throw fail("conflict", "Multiple vault items use the configured name.");
      if (matches.length === 1) {
        if (!marker) throw fail("conflict", "A pre-existing item uses the configured name.");
        check(matches[0]);
        const result = parse(await runCommand(["get", "item", matches[0].id, "--raw"]));
        check(result, matches[0].id);
        record("existing");
        return { id: result.id, collectionId: p.collectionId, status: "existing" };
      }
      // A previous attempt may have completed remotely even if its response timed out.
      // Never generate another secret automatically when a durable marker is present.
      if (marker) throw fail("uncertain", "Previous attempt needs operator reconciliation; no write performed.");
      marker = randomUUID();
      const handle = await open(markerFile, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify({ marker, name: spec.name, organizationId: p.organizationId, collectionId: p.collectionId }));
        await handle.sync();
      } finally { await handle.close(); }

      const item = {
        type: 1, name: spec.name, organizationId: p.organizationId,
        collectionIds: [p.collectionId], notes: "MCP provisioning: " + marker,
        login: { username: spec.username, password: secret(), uris: [] },
        fields: spec.hiddenFields.map(name => ({ name, type: 1, value: secret(spec.hiddenFieldLengths[name] ?? 64) })),
      };
      // Encoded JSON is still sensitive; stdin only. Never emit CLI output or errors.
      const encoded = Buffer.from(JSON.stringify(item), "utf8").toString("base64");
      const created = parse(await runCommand(["create", "item", "--raw"], encoded));
      check(created, undefined, item);
      await runCommand(["sync"]);
      const readback = parse(await runCommand(["get", "item", created.id, "--raw"]));
      check(readback, created.id, item);
      record("created");
      return { id: created.id, collectionId: p.collectionId, status: "created" };
    } catch (error) {
      // Never pass through command output, request bodies or arbitrary errors.
      record(error instanceof VaultError ? error.code : "error");
      throw error instanceof VaultError ? error : fail("provision_failed", "Provisioning failed.");
    } finally {
      if (acquired) await rmdir(lock).catch(() => {});
    }
  };
}
