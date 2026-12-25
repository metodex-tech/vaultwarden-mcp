import { readFile } from "node:fs/promises";
import { decodeText } from "./text.js";

export const APPROVAL_MODES = new Set(["never", "always"]);

/**
 * Read a policy file. A missing file is an empty (deny-all) policy; any other
 * error is surfaced so callers fail closed.
 */
export async function loadPolicyFile(path) {
  let text;
  try {
    text = decodeText(await readFile(path));
  } catch (error) {
    if (error?.code === "ENOENT") return { items: {} };
    throw error;
  }
  const policy = JSON.parse(text);
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) {
    throw new Error("Policy must be a JSON object.");
  }
  return policy;
}

export function createPolicyLoader(path) {
  return () => loadPolicyFile(path);
}

/** Return the use_secret rule for item/field, or undefined when none is defined. */
export function getUseRule(policy, id, field) {
  const rule = policy?.use?.[id]?.[field];
  return rule && typeof rule === "object" && !Array.isArray(rule) ? rule : undefined;
}

export function approvalMode(policy, tool, rule, fallback = "never") {
  const candidates = [rule?.approval, policy?.approval?.[tool], fallback];
  // The most specific setting wins; an unrecognized value fails closed.
  const chosen = candidates.find((candidate) => candidate !== undefined);
  return APPROVAL_MODES.has(chosen) ? chosen : "always";
}

/**
 * Match a concrete URL against allowlist prefixes such as "https://api.example.com/v1/".
 * Origins (scheme + host + port) must match exactly and the path must start with the
 * allowed path, so "api.example.com.evil.net" or "api.example.com@evil.net" never match.
 */
export function matchAllowedUrl(url, allowedUrls) {
  let target;
  try {
    target = url instanceof URL ? url : new URL(url);
  } catch {
    return false;
  }
  if (target.username || target.password) return false;
  if (!Array.isArray(allowedUrls)) return false;
  return allowedUrls.some((entry) => {
    if (typeof entry !== "string") return false;
    let allowed;
    try {
      allowed = new URL(entry);
    } catch {
      return false;
    }
    if (allowed.origin !== target.origin || allowed.origin === "null") return false;
    const prefix = allowed.pathname;
    if (prefix === "/" || target.pathname === prefix) return true;
    const base = prefix.endsWith("/") ? prefix : `${prefix}/`;
    return target.pathname.startsWith(base);
  });
}

/**
 * Describe one policy reference without resolving the vault field. This is
 * advisory only: the real use call still checks policy, counter and approval.
 * Never return configured URL queries, fragments, credentials, or unknown data.
 */
export function describeAccessPolicy(policy, id, field, fallback = "never", now = Date.now()) {
  const readable = Array.isArray(policy?.items?.[id]) && policy.items[id].includes(field);
  const read = { allowed: readable, approval: readable ? approvalMode(policy, "get_secret", undefined, fallback) : null };
  const rule = getUseRule(policy, id, field);
  if (!rule) return { read, use: { configured: false, eligibleByPolicy: false, reason: "not_allowed" } };
  const http = rule.http;
  const urls = (Array.isArray(http?.allowedUrls) ? http.allowedUrls : []).flatMap((entry) => {
    try {
      const u = new URL(entry);
      if (u.username || u.password || !["https:", "http:"].includes(u.protocol)) return [];
      if (u.protocol === "http:" && http.allowInsecureHttp !== true) return [];
      return [u.origin + u.pathname];
    } catch { return []; }
  });
  const validMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
  const methods = http?.methods === undefined ? validMethods
    : Array.isArray(http.methods) ? validMethods.filter((m) => http.methods.includes(m)) : [];
  const hasExpiry = rule.expiresAt !== undefined;
  const expiry = hasExpiry && typeof rule.expiresAt === "string" ? Date.parse(rule.expiresAt) : NaN;
  const hasLimit = rule.maxUses !== undefined;
  const limitValid = !hasLimit || (Number.isInteger(rule.maxUses) && rule.maxUses >= 0);
  let reason = null;
  if (hasExpiry && (!Number.isFinite(expiry) || expiry <= now)) reason = "grant_expired";
  else if (!limitValid || rule.maxUses === 0) reason = "grant_exhausted";
  else if (!urls.length || !methods.length) reason = "not_allowed";
  return { read, use: {
    configured: true, eligibleByPolicy: reason === null, reason,
    approval: approvalMode(policy, "use_secret", rule, fallback),
    allowedUrlPrefixes: [...new Set(urls)], methods,
    expiresAt: Number.isFinite(expiry) ? new Date(expiry).toISOString() : null,
    maxUses: hasLimit && limitValid ? rule.maxUses : null,
    remainingUses: null,
  } };
}