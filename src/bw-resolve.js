import { readFileSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";

const NODE_SCRIPT_EXTS = new Set([".cjs", ".js", ".mjs"]);
const SHIM_EXTS = new Set([".cmd", ".bat", ".ps1", ""]);

export class BwNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "BwNotFoundError";
  }
}

function envValue(env, name) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key ? env[key] : undefined;
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function nodeScript(script) {
  return { command: process.execPath, args: [script], path: script };
}

/** Find the JS entry point behind an npm shim (bw.cmd / bw.ps1 / bw) for @bitwarden/cli. */
function shimTarget(shimPath) {
  const dir = dirname(shimPath);
  try {
    const text = readFileSync(shimPath, "utf8");
    const match = text.match(/(?:%~?dp0%?|\$basedir|\$\{?basedir\}?)[\\/]+([^"'\s%]+\.(?:c|m)?js)/i);
    if (match) {
      const target = join(dir, ...match[1].split(/[\\/]+/));
      if (isFile(target)) return target;
    }
  } catch {
    // Fall through to the package.json lookup.
  }
  const pkgDir = join(dir, "node_modules", "@bitwarden", "cli");
  try {
    const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
    const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.bw;
    if (bin && isFile(join(pkgDir, bin))) return join(pkgDir, bin);
  } catch {
    // Not an npm install of @bitwarden/cli.
  }
  return null;
}

function windowsCandidates(executable, env) {
  const pathExts = (envValue(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD")
    .split(";").filter(Boolean).map((e) => e.toLowerCase());
  const exts = [...new Set([...pathExts, ".exe", ".cmd", ".bat", ".ps1"]), ""];
  const hasDir = isAbsolute(executable) || executable.includes("/") || executable.includes("\\");
  const dirs = hasDir ? [""] : (envValue(env, "PATH") || "").split(";").filter(Boolean);
  const out = [];
  for (const dir of dirs) {
    for (const ext of exts) out.push(dir ? join(dir, executable + ext) : resolve(executable + ext));
  }
  return out;
}

function windowsSpec(candidate) {
  const ext = extname(candidate).toLowerCase();
  if (NODE_SCRIPT_EXTS.has(ext)) return nodeScript(candidate);
  if (ext === ".exe" || ext === ".com") return { command: candidate, args: [], path: candidate };
  if (SHIM_EXTS.has(ext)) {
    const target = shimTarget(candidate);
    if (target) return { ...nodeScript(target), path: candidate };
    if (ext === "") return null;
    throw new BwNotFoundError(
      `Found ${candidate}, but it is not an npm shim for @bitwarden/cli and .cmd/.bat/.ps1 files can't be run without a shell. Set BW_CLI_PATH to bw.exe or to @bitwarden/cli's build/bw.js.`,
    );
  }
  return null;
}

/**
 * Resolve how to start the Bitwarden CLI without a shell.
 * Returns { command, args, path }: spawn(command, [...args, ...bwArgs]).
 * - *.js/*.cjs/*.mjs → run with the current Node.
 * - Windows: search PATH with PATHEXT; bw.exe runs directly, an npm shim (bw.cmd/bw.ps1) runs
 *   its JS entry point with Node (Node refuses to spawn .cmd without a shell, and a shell would
 *   expose arguments to cmd.exe parsing).
 * - Elsewhere: leave PATH lookup to spawn.
 */
export function resolveBwCommand(executable = "bw", { platform = process.platform, env = process.env } = {}) {
  if (NODE_SCRIPT_EXTS.has(extname(executable).toLowerCase())) return nodeScript(executable);
  if (platform !== "win32") return { command: executable, args: [], path: executable };
  for (const candidate of windowsCandidates(executable, env)) {
    if (!isFile(candidate)) continue;
    const spec = windowsSpec(candidate);
    if (spec) return spec;
  }
  throw new BwNotFoundError(
    `Bitwarden CLI (${executable}) was not found on PATH. Install it with "npm.cmd install -g @bitwarden/cli" (or bw.exe from bitwarden.com), or set BW_CLI_PATH.`,
  );
}

const cache = new Map();

/** Cached resolveBwCommand; failures are not cached, so installing bw later works without restart. */
export function bwCommand(executable = "bw", env = process.env) {
  const key = `${executable}\u0000${envValue(env, "PATH") ?? ""}`;
  if (!cache.has(key)) cache.set(key, resolveBwCommand(executable, { env }));
  return cache.get(key);
}
