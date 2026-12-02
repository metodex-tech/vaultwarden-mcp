import { approvalMode, getUseRule, matchAllowedUrl } from "./policy.js";
import { createUseCounter } from "./use-counter.js";
import { isValidSecretRef, VaultError } from "./vault.js";

export const PLACEHOLDER = "{{secret}}";
export const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "connection", "transfer-encoding"]);
const MAX_REQUEST_BODY = 1024 * 1024;
const REDACTED = "[REDACTED]";

/** Every representation of the secret that could plausibly be echoed back. */
export function secretVariants(value) {
  const variants = new Set([value]);
  variants.add(encodeURIComponent(value));
  variants.add(encodeURIComponent(value).replace(/%20/g, "+"));
  const base64 = Buffer.from(value, "utf8").toString("base64");
  variants.add(base64);
  variants.add(base64.replace(/=+$/, ""));
  variants.add(Buffer.from(value, "utf8").toString("base64url"));
  variants.add(JSON.stringify(value).slice(1, -1));
  variants.delete("");
  // Longest first, so a longer encoding is not partially replaced by a shorter one.
  return [...variants].sort((a, b) => b.length - a.length);
}

export function maskSecret(text, value) {
  let masked = text;
  for (const variant of secretVariants(value)) {
    masked = masked.split(variant).join(REDACTED);
  }
  return masked;
}

function substitute(template, replacement) {
  return template.split(PLACEHOLDER).join(replacement);
}

async function readLimited(response, limit) {
  if (!response.body) return { buffer: Buffer.alloc(0), truncated: false };
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      size += value.byteLength;
      if (size > limit) {
        truncated = true;
        break;
      }
    }
  } finally {
    if (truncated) await reader.cancel().catch(() => {});
    else reader.releaseLock?.();
  }
  const buffer = Buffer.concat(chunks);
  return { buffer: truncated ? buffer.subarray(0, limit) : buffer, truncated };
}

function validateRequest(request) {
  if (!request || typeof request !== "object") {
    throw new VaultError("invalid_request", "A request object is required.");
  }
  const method = String(request.method ?? "GET").toUpperCase();
  if (!HTTP_METHODS.includes(method)) {
    throw new VaultError("invalid_request", `Unsupported HTTP method; use one of ${HTTP_METHODS.join(", ")}.`);
  }
  if (typeof request.url !== "string" || request.url.length > 8192) {
    throw new VaultError("invalid_request", "A request URL is required.");
  }
  const headers = request.headers ?? {};
  if (typeof headers !== "object" || Array.isArray(headers)) {
    throw new VaultError("invalid_request", "Headers must be an object of strings.");
  }
  for (const [name, value] of Object.entries(headers)) {
    if (!HEADER_NAME.test(name) || FORBIDDEN_HEADERS.has(name.toLowerCase()) || typeof value !== "string") {
      throw new VaultError("invalid_request", `Header "${name}" is not allowed.`);
    }
  }
  const body = request.body;
  if (body !== undefined && (typeof body !== "string" || body.length > MAX_REQUEST_BODY)) {
    throw new VaultError("invalid_request", "Body must be a string of at most 1 MiB.");
  }
  if (body !== undefined && (method === "GET" || method === "HEAD")) {
    throw new VaultError("invalid_request", "GET and HEAD requests cannot have a body.");
  }
  return { method, url: request.url, headers, body };
}

/**
 * use_secret: inject a vault secret into an outbound HTTP request without ever
 * returning the secret to the model. Governed by policy.use[<id>][<field>].
 */
export function createSecretUser({
  vault,
  loadPolicy,
  audit = () => {},
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  defaultApproval = "never",
  timeoutMs = 15_000,
  maxResponseBytes = 32 * 1024,
  counter = createUseCounter(),
} = {}) {

  async function useSecret({ id, field, request } = {}, { approve } = {}) {
    const entry = { tool: "use_secret", id, field };
    const record = (result, extra = {}) => audit({ ...entry, ...extra, result });

    if (!isValidSecretRef(id, field)) {
      record("invalid_request");
      throw new VaultError("invalid_request", "Invalid item id or field.");
    }

    let req;
    let templateUrl;
    try {
      req = validateRequest(request);
      templateUrl = new URL(req.url);
    } catch (error) {
      record("invalid_request");
      if (error instanceof VaultError) throw error;
      throw new VaultError("invalid_request", "The request URL is not valid.");
    }
    entry.method = req.method;
    entry.origin = templateUrl.origin;
    entry.path = templateUrl.pathname;

    let policy;
    try {
      policy = await loadPolicy();
    } catch {
      record("policy_error");
      throw new VaultError("policy_error", "The secret policy could not be read.");
    }

    const rule = getUseRule(policy, id, field);
    if (!rule) {
      record("denied");
      throw new VaultError("not_allowed", "This item field has no use_secret rule in the policy.");
    }

    if (rule.expiresAt !== undefined) {
      const expires = Date.parse(rule.expiresAt);
      if (!Number.isFinite(expires) || now() >= expires) {
        record("expired");
        throw new VaultError("grant_expired", "The use_secret grant for this field has expired.");
      }
    }

    const limited = rule.maxUses !== undefined;
    const max = Number(rule.maxUses);
    if (limited && (!Number.isInteger(max) || max < 0)) {
      record("exhausted");
      throw new VaultError("grant_exhausted", "The use_secret grant for this field has no uses left.");
    }

    const httpRule = rule.http ?? {};
    const allowedMethods = Array.isArray(httpRule.methods)
      ? httpRule.methods.map((m) => String(m).toUpperCase())
      : HTTP_METHODS;
    const allowInsecure = httpRule.allowInsecureHttp === true;
    if (!allowedMethods.includes(req.method)) {
      record("denied");
      throw new VaultError("not_allowed", "This HTTP method is not allowed for this secret.");
    }
    if (templateUrl.protocol !== "https:" && !(allowInsecure && templateUrl.protocol === "http:")) {
      record("denied");
      throw new VaultError("not_allowed", "Only https:// URLs are allowed for this secret.");
    }
    if (!matchAllowedUrl(templateUrl, httpRule.allowedUrls)) {
      record("denied");
      throw new VaultError("not_allowed", "This URL is not in the allowedUrls list for this secret.");
    }

    const placeholderIn = req.url.includes(PLACEHOLDER)
      || Object.values(req.headers).some((v) => v.includes(PLACEHOLDER))
      || (req.body ?? "").includes(PLACEHOLDER);
    if (!placeholderIn) {
      record("invalid_request");
      throw new VaultError("invalid_request", `Put the ${PLACEHOLDER} placeholder in the URL, a header, or the body.`);
    }

    // Reserve a use synchronously so concurrent calls cannot all pass the limit check
    // while awaiting the vault or the approver. Released below if nothing is sent.
    let reserved = false;
    if (limited) {
      try {
        reserved = counter.reserve(id, field, max);
      } catch (error) {
        record(error instanceof VaultError ? error.code : "state_error");
        throw error instanceof VaultError ? error : new VaultError("state_error", "The use_secret counter state could not be updated.");
      }
      if (!reserved) {
        record("exhausted");
        throw new VaultError("grant_exhausted", "The use_secret grant for this field has no uses left.");
      }
    }

    let sent = false;
    try {
      const { value, name } = await vault.resolveSecret(id, field);

      if (approvalMode(policy, "use_secret", rule, defaultApproval) === "always") {
        const approved = typeof approve === "function"
          ? await approve({ tool: "use_secret", id, field, itemName: name, method: req.method, url: `${templateUrl.origin}${templateUrl.pathname}` })
          : false;
        if (!approved) {
          throw new VaultError("approval_rejected", "The request was not approved by the user.");
        }
      }

      const finalUrl = new URL(substitute(req.url, encodeURIComponent(value)));
      if (finalUrl.origin !== templateUrl.origin || !matchAllowedUrl(finalUrl, httpRule.allowedUrls)) {
        throw new VaultError("not_allowed", "The secret must not change the request destination.");
      }
      const headers = Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [k, substitute(v, value)]),
      );
      const body = req.body === undefined ? undefined : substitute(req.body, value);

      sent = true;
      let response;
      try {
        response = await fetchImpl(finalUrl.href, {
          method: req.method,
          headers,
          body,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        // The underlying error message may contain the URL (and therefore the secret).
        throw new VaultError("request_failed", "The outbound HTTP request failed or timed out.");
      }

      const longest = secretVariants(value)[0].length;
      const { buffer, truncated: overRead } = await readLimited(response, maxResponseBytes + longest);
      let text = maskSecret(buffer.toString("utf8"), value);
      let truncated = overRead;
      if (Buffer.byteLength(text, "utf8") > maxResponseBytes) {
        text = Buffer.from(text, "utf8").subarray(0, maxResponseBytes).toString("utf8");
        truncated = true;
      }
      const location = response.headers.get("location");
      const result = {
        status: response.status,
        statusText: maskSecret(response.statusText ?? "", value),
        contentType: response.headers.get("content-type") ?? "",
        ...(location ? { location: maskSecret(location, value) } : {}),
        body: text,
        truncated,
      };
      record("used", { status: response.status });
      return result;
    } catch (error) {
      if (reserved && !sent) {
        try {
          counter.release(id, field);
        } catch {
          // Fail closed: a reservation that cannot be released only costs one use.
        }
      }
      record(error instanceof VaultError ? error.code : "error");
      if (error instanceof VaultError) throw error;
      throw new VaultError("request_failed", "The use_secret request failed.");
    }
  }

  return { useSecret };
}
