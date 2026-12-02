import test from "node:test";
import assert from "node:assert/strict";
import { createSecretUser, maskSecret } from "../src/use-secret.js";
import { VaultError } from "../src/vault.js";

const ID = "11111111-2222-3333-4444-555555555555";
const SECRET = "s3cr3t/token+value";

function setup(rule, { policyExtra = {}, response, now } = {}) {
  const calls = [];
  const auditLog = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return response ?? new Response(`echo ${init.headers?.Authorization ?? ""} ${url}`, { status: 200, headers: { "content-type": "text/plain" } });
  };
  const vault = { resolveSecret: async () => ({ value: SECRET, name: "API key" }) };
  const policy = { items: {}, use: { [ID]: { password: rule } }, ...policyExtra };
  const user = createSecretUser({
    vault,
    loadPolicy: async () => policy,
    audit: (entry) => auditLog.push(entry),
    fetchImpl,
    ...(now ? { now } : {}),
  });
  return { user, calls, auditLog };
}

const baseRule = { http: { allowedUrls: ["https://api.example.com/v1/"] } };
const request = (extra = {}) => ({
  method: "GET",
  url: "https://api.example.com/v1/me",
  headers: { Authorization: "Bearer {{secret}}" },
  ...extra,
});

test("injects the secret into the outbound request and masks it in the response", async () => {
  const { user, calls, auditLog } = setup(baseRule);
  const result = await user.useSecret({ id: ID, field: "password", request: request() });
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${SECRET}`);
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(result.status, 200);
  assert.doesNotMatch(JSON.stringify(result), /s3cr3t/);
  assert.match(result.body, /\[REDACTED\]/);
  assert.equal(auditLog.at(-1).result, "used");
  assert.doesNotMatch(JSON.stringify(auditLog), /s3cr3t/);
});

test("masks URL-encoded and base64 forms of the secret", () => {
  const text = `a ${encodeURIComponent(SECRET)} b ${Buffer.from(SECRET).toString("base64")} c`;
  assert.doesNotMatch(maskSecret(text, SECRET), /s3cr3t|czNjcjN0/);
});

test("denies fields without a rule and URLs outside allowedUrls", async () => {
  const { user, calls } = setup(baseRule);
  await assert.rejects(user.useSecret({ id: ID, field: "notes", request: request() }), { code: "not_allowed" });
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request({ url: "https://evil.example.net/v1/me" }) }),
    { code: "not_allowed" },
  );
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request({ url: "http://api.example.com/v1/me" }) }),
    { code: "not_allowed" },
  );
  assert.equal(calls.length, 0);
});

test("enforces maxUses and expiresAt", async () => {
  const limited = setup({ ...baseRule, maxUses: 1 });
  await limited.user.useSecret({ id: ID, field: "password", request: request() });
  await assert.rejects(limited.user.useSecret({ id: ID, field: "password", request: request() }), { code: "grant_exhausted" });

  const expired = setup({ ...baseRule, expiresAt: "2020-01-01T00:00:00Z" });
  await assert.rejects(expired.user.useSecret({ id: ID, field: "password", request: request() }), { code: "grant_expired" });
  assert.equal(expired.calls.length, 0);
});

test("requires approval when configured and fails closed without an approver", async () => {
  const { user, calls, auditLog } = setup({ ...baseRule, approval: "always" });
  await assert.rejects(user.useSecret({ id: ID, field: "password", request: request() }), { code: "approval_unavailable" });
  assert.equal(auditLog.at(-1).result, "approval_unavailable");
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request() }, { approve: async () => ({ approved: false, reason: "unavailable" }) }),
    { code: "approval_unavailable" },
  );
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request() }, { approve: async () => { throw new Error("timeout"); } }),
    { code: "approval_unavailable" },
  );
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request() }, { approve: async () => false }),
    { code: "approval_declined" },
  );
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request() }, { approve: async () => ({ approved: false, reason: "declined" }) }),
    { code: "approval_declined" },
  );
  assert.equal(calls.length, 0);
  assert.equal(auditLog.at(-1).result, "approval_declined");

  let asked;
  const ok = await user.useSecret({ id: ID, field: "password", request: request() }, {
    approve: async (details) => { asked = details; return true; },
  });
  assert.equal(ok.status, 200);
  assert.equal(asked.itemName, "API key");
  assert.equal(asked.url, "https://api.example.com/v1/me");
});

test("rejects requests without a placeholder or with forbidden headers", async () => {
  const { user } = setup(baseRule);
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request({ headers: {} }) }),
    (error) => error instanceof VaultError && error.code === "invalid_request",
  );
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request({ headers: { Host: "{{secret}}" } }) }),
    { code: "invalid_request" },
  );
});

test("does not leak the secret through a failing fetch error", async () => {
  const vault = { resolveSecret: async () => ({ value: SECRET, name: "x" }) };
  const user = createSecretUser({
    vault,
    loadPolicy: async () => ({ use: { [ID]: { password: baseRule } } }),
    fetchImpl: async (url) => { throw new Error(`connect failed ${url}`); },
  });
  await assert.rejects(
    user.useSecret({ id: ID, field: "password", request: request({ url: "https://api.example.com/v1/{{secret}}" }) }),
    (error) => error.code === "request_failed" && !error.message.includes("s3cr3t"),
  );
});

test("reserves maxUses slots atomically under concurrent calls", async () => {
  const calls = [];
  const slow = () => new Promise((resolve) => setTimeout(resolve, 20));
  const user = createSecretUser({
    vault: { resolveSecret: async () => { await slow(); return { value: SECRET, name: "API key" }; } },
    loadPolicy: async () => ({ items: {}, use: { [ID]: { password: { ...baseRule, maxUses: 3, approval: "always" } } } }),
    fetchImpl: async (url) => { calls.push(url); return new Response("ok"); },
  });
  const approve = async () => { await slow(); return true; };
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, () => user.useSecret({ id: ID, field: "password", request: request() }, { approve })),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.code === "grant_exhausted"));
  assert.equal(calls.length, 3);
});

test("releases the reserved use when approval is rejected or nothing is sent", async () => {
  let allow = false;
  let failVault = true;
  const user = createSecretUser({
    vault: {
      resolveSecret: async () => {
        if (failVault) throw new VaultError("vault_locked", "locked");
        return { value: SECRET, name: "API key" };
      },
    },
    loadPolicy: async () => ({ items: {}, use: { [ID]: { password: { ...baseRule, maxUses: 1, approval: "always" } } } }),
    fetchImpl: async () => new Response("ok"),
  });
  const approve = async () => allow;
  await assert.rejects(user.useSecret({ id: ID, field: "password", request: request() }, { approve }), { code: "vault_locked" });
  failVault = false;
  await assert.rejects(user.useSecret({ id: ID, field: "password", request: request() }, { approve }), { code: "approval_declined" });
  allow = true;
  await user.useSecret({ id: ID, field: "password", request: request() }, { approve });
  await assert.rejects(user.useSecret({ id: ID, field: "password", request: request() }, { approve }), { code: "grant_exhausted" });
});
