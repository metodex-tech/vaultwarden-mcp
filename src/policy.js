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
