import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { ConfigError, LOOPBACK_HOSTS, loadConfig, readTokenFromConfig, VERSION } from "./config.js";
import { createMcpServer } from "./mcp.js";
import { createRuntime } from "./runtime.js";

const MCP_PATH = "/mcp";
const MIN_TOKEN_LENGTH = 24;
const sha256 = (value) => createHash("sha256").update(value).digest();

/** Static bearer token: one shared identity ("default"). */
export function createTokenVerifier(expected) {
  if (!expected || expected.length < MIN_TOKEN_LENGTH) {
    throw new ConfigError(`VW_HTTP_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters (try: openssl rand -hex 32).`);
  }
  const expectedDigest = sha256(expected);
  return {
    async verifyAccessToken(token) {
      if (!timingSafeEqual(sha256(token), expectedDigest)) {
        throw new InvalidTokenError("Invalid token");
      }
      return {
        token,
        clientId: "static-token",
        scopes: [],
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        extra: { userKey: "default" },
      };
    },
  };
}

/** OIDC access-token (JWT) verifier using the issuer's discovery document and JWKS. */
export async function createOidcVerifier({ issuer, audience, fetchImpl = fetch }) {
  if (!issuer) throw new ConfigError("VW_OIDC_ISSUER is required when VW_AUTH=oidc.");
  if (!audience) throw new ConfigError("VW_OIDC_AUDIENCE is required when VW_AUTH=oidc (the client id / audience your provider puts in access tokens).");
  const { createRemoteJWKSet, jwtVerify } = await import("jose");
  const discoveryUrl = `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
  const response = await fetchImpl(discoveryUrl, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new ConfigError(`OIDC discovery failed: ${discoveryUrl} returned ${response.status}.`);
  const metadata = await response.json();
  if (!metadata?.jwks_uri || !metadata?.issuer) throw new ConfigError("OIDC discovery document has no jwks_uri/issuer.");
  const jwks = createRemoteJWKSet(new URL(metadata.jwks_uri));

  return {
    metadata,
    async verifyAccessToken(token) {
      let payload;
      try {
        ({ payload } = await jwtVerify(token, jwks, { issuer: metadata.issuer, audience }));
      } catch {
        throw new InvalidTokenError("Invalid or expired token");
      }
      if (typeof payload.sub !== "string" || !payload.sub || typeof payload.exp !== "number") {
        throw new InvalidTokenError("Token is missing sub or exp");
      }
      const scopes = typeof payload.scope === "string"
        ? payload.scope.split(" ").filter(Boolean)
        : (Array.isArray(payload.scp) ? payload.scp.map(String) : []);
      return {
        token,
        clientId: String(payload.azp ?? payload.client_id ?? ""),
        scopes,
        expiresAt: payload.exp,
        extra: {
          userKey: payload.sub,
          email: typeof payload.email === "string" ? payload.email : undefined,
          username: typeof payload.preferred_username === "string" ? payload.preferred_username : undefined,
        },
      };
    },
  };
}

/** Directory name for a user: the sub itself when it is filesystem-safe, otherwise a hash. */
export function userDirName(userKey) {
  if (/^[A-Za-z0-9._-]{1,128}$/.test(userKey) && userKey !== "." && userKey !== "..") return userKey;
  return `u-${sha256(userKey).toString("hex").slice(0, 32)}`;
}

function userKeyOf(auth) {
  return auth?.extra?.userKey ?? "default";
}

function isUserAllowed(config, auth) {
  if (config.allowedUsers.length === 0) return true;
  const ids = [auth?.extra?.userKey, auth?.extra?.email, auth?.extra?.username].filter(Boolean);
  return ids.some((id) => config.allowedUsers.includes(id));
}

function jsonRpcError(res, status, message) {
  res.status(status).json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
}

export async function startHttp(config = loadConfig(), { log = (line) => process.stderr.write(`${line}\n`), fetchImpl } = {}) {
  const { host, port, publicUrl } = config.http;
  const loopback = LOOPBACK_HOSTS.has(host);
  const mode = config.auth.mode;

  let verifier;
  if (mode === "token") {
    verifier = createTokenVerifier(readTokenFromConfig(config.auth));
  } else if (mode === "oidc") {
    if (!publicUrl) throw new ConfigError("VW_PUBLIC_URL is required when VW_AUTH=oidc (e.g. https://vault-mcp.example.com).");
    verifier = await createOidcVerifier({ issuer: config.auth.oidcIssuer, audience: config.auth.oidcAudience });
  } else if (mode === "none") {
    if (!loopback) throw new ConfigError("VW_AUTH=none is only allowed when VW_HTTP_HOST is a loopback address.");
  } else {
    throw new ConfigError("VW_AUTH must be one of: oidc, token, none.");
  }

  let allowedHosts = config.http.allowedHosts;
  if (allowedHosts.length === 0 && !loopback && publicUrl) allowedHosts = [new URL(publicUrl).hostname, "localhost", "127.0.0.1", "[::1]"];
  const app = createMcpExpressApp({ host, ...(allowedHosts.length ? { allowedHosts } : {}) });
  app.disable("x-powered-by");

  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", name: "vaultwarden-mcp", version: VERSION });
  });

  let resourceMetadataUrl;
  if (mode === "oidc") {
    resourceMetadataUrl = `${publicUrl}/.well-known/oauth-protected-resource${MCP_PATH}`;
    const prm = {
      resource: `${publicUrl}${MCP_PATH}`,
      authorization_servers: [verifier.metadata.issuer],
      scopes_supported: config.auth.requiredScopes.length ? config.auth.requiredScopes : undefined,
      bearer_methods_supported: ["header"],
      resource_name: "Vaultwarden MCP",
    };
    app.get(["/.well-known/oauth-protected-resource", `/.well-known/oauth-protected-resource${MCP_PATH}`], (_req, res) => {
      res.json(prm);
    });
  }

  const auth = verifier
    ? requireBearerAuth({ verifier, requiredScopes: config.auth.requiredScopes, resourceMetadataUrl })
    : (_req, _res, next) => next();

  const runtimes = new Map();
  function runtimeFor(authInfo) {
    const userKey = userKeyOf(authInfo);
    const cached = runtimes.get(userKey);
    if (cached) return cached;
    let runtime;
    if (config.usersDir) {
      const dir = join(config.usersDir, userDirName(userKey));
      if (!existsSync(dir)) return undefined;
      runtime = createRuntime(config, {
        policyPath: join(dir, "policy.json"),
        sessionFile: join(dir, "session"),
        appDataDir: join(dir, "bw"),
        auditContext: { user: userKey },
        stateFile: config.stateDir
          ? join(config.stateDir, "users", userDirName(userKey), "use-counts.json")
          : undefined,
        fetchImpl,
      });
    } else {
      runtime = createRuntime(config, {
        auditContext: mode === "oidc" ? { user: userKey } : {},
        fetchImpl,
      });
    }
    runtimes.set(userKey, runtime);
    return runtime;
  }

  const sessions = new Map();
  const sweep = setInterval(() => {
    const cutoff = Date.now() - config.http.sessionIdleMs;
    for (const [id, session] of sessions) {
      if (session.lastSeen < cutoff) {
        sessions.delete(id);
        session.transport.close().catch(() => {});
      }
    }
  }, 60_000);
  sweep.unref();

  function existingSession(req, res) {
    const sessionId = req.headers["mcp-session-id"];
    const session = typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
    // A session is bound to the identity that created it; anyone else gets "not found".
    if (!session || session.userKey !== userKeyOf(req.auth)) {
      jsonRpcError(res, 404, "Session not found");
      return undefined;
    }
    session.lastSeen = Date.now();
    return session;
  }

  app.post(MCP_PATH, auth, async (req, res) => {
    try {
      if (req.headers["mcp-session-id"]) {
        const session = existingSession(req, res);
        if (session) await session.transport.handleRequest(req, res, req.body);
        return;
      }
      if (!isInitializeRequest(req.body)) {
        jsonRpcError(res, 400, "Bad Request: no valid session id");
        return;
      }
      if (!isUserAllowed(config, req.auth)) {
        jsonRpcError(res, 403, "This user is not allowed to use this server.");
        return;
      }
      const runtime = runtimeFor(req.auth);
      if (!runtime) {
        jsonRpcError(res, 403, "This user has no vault provisioned on this server.");
        return;
      }
      const userKey = userKeyOf(req.auth);
      const server = createMcpServer(runtime);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sessionId) => {
          sessions.set(sessionId, { transport, server, userKey, lastSeen: Date.now() });
        },
      });
      transport.onclose = () => {
        if (transport.sessionId) sessions.delete(transport.sessionId);
      };
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) jsonRpcError(res, 500, "Internal server error");
    }
  });

  const handleSessionRequest = async (req, res) => {
    try {
      const session = existingSession(req, res);
      if (session) await session.transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) jsonRpcError(res, 500, "Internal server error");
    }
  };
  app.get(MCP_PATH, auth, handleSessionRequest);
  app.delete(MCP_PATH, auth, handleSessionRequest);

  const httpServer = await new Promise((resolve, reject) => {
    const listener = app.listen(port, host, (error) => (error ? reject(error) : resolve(listener)));
    listener.once("error", reject);
  });
  const address = httpServer.address();
  const shownHost = address.family === "IPv6" ? `[${address.address}]` : address.address;
  log(`vaultwarden-mcp ${VERSION}: listening on http://${shownHost}:${address.port}${MCP_PATH} (auth: ${mode}${config.usersDir ? ", multi-user" : ""})`);

  return {
    httpServer,
    port: address.port,
    async close() {
      clearInterval(sweep);
      for (const session of sessions.values()) await session.transport.close().catch(() => {});
      sessions.clear();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}
