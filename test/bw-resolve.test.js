import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BwNotFoundError, resolveBwCommand } from "../src/bw-resolve.js";

const root = mkdtempSync(join(tmpdir(), "vw-bw-resolve-"));
after(() => rmSync(root, { recursive: true, force: true }));
const win = (path, pathext) => ({ platform: "win32", env: { Path: path, ...(pathext ? { PATHEXT: pathext } : {}) } });

// The shim npm writes for `npm install -g @bitwarden/cli` on Windows.
const NPM_CMD_SHIM = `@ECHO off\r
GOTO start\r
:find_dp0\r
SET dp0=%~dp0\r
EXIT /b\r
:start\r
SETLOCAL\r
CALL :find_dp0\r
IF EXIST "%dp0%\\node.exe" (\r
  SET "_prog=%dp0%\\node.exe"\r
) ELSE (\r
  SET "_prog=node"\r
)\r
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@bitwarden\\cli\\build\\bw.js" %*\r
`;

function npmPrefix(name, { shim = NPM_CMD_SHIM, entry = "build/bw.js" } = {}) {
  const dir = join(root, name);
  const pkg = join(dir, "node_modules", "@bitwarden", "cli");
  mkdirSync(join(pkg, entry.split("/")[0]), { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@bitwarden/cli", bin: { bw: entry } }));
  writeFileSync(join(pkg, ...entry.split("/")), "// bw\n");
  writeFileSync(join(dir, "bw.cmd"), shim);
  writeFileSync(join(dir, "bw.ps1"), "#!/usr/bin/env pwsh\n");
  return { dir, entry: join(pkg, ...entry.split("/")) };
}

test("windows: npm bw.cmd shim runs the @bitwarden/cli JS entry with node, no shell", () => {
  const { dir, entry } = npmPrefix("npm");
  const spec = resolveBwCommand("bw", win(`${join(root, "empty")};${dir}`));
  assert.equal(spec.command, process.execPath);
  assert.deepEqual(spec.args, [entry]);
  assert.equal(spec.path, join(dir, "bw.cmd"));
});

test("windows: unparseable shim falls back to package.json bin", () => {
  const { dir, entry } = npmPrefix("npm-bin", { shim: "@ECHO off\r\nnode something %*\r\n", entry: "dist/main.js" });
  assert.deepEqual(resolveBwCommand("bw", win(dir)).args, [entry]);
});

test("windows: bw.exe runs directly and wins by PATH order", () => {
  const exeDir = join(root, "exe");
  mkdirSync(exeDir, { recursive: true });
  writeFileSync(join(exeDir, "bw.exe"), "MZ");
  const { dir } = npmPrefix("npm-later");
  const spec = resolveBwCommand("bw", win(`${exeDir};${dir}`, ".COM;.EXE;.BAT;.CMD"));
  assert.equal(spec.command, join(exeDir, "bw.exe"));
  assert.deepEqual(spec.args, []);
});

test("windows: BW_CLI_PATH may point at a shim, an .exe, or a .js entry", () => {
  const { dir, entry } = npmPrefix("explicit");
  assert.deepEqual(resolveBwCommand(join(dir, "bw.cmd"), win("")).args, [entry]);
  assert.deepEqual(resolveBwCommand(join(dir, "bw"), win("")).args, [entry]);
  assert.deepEqual(resolveBwCommand(entry, win("")), { command: process.execPath, args: [entry], path: entry });
});

test("windows: a .cmd that is not an npm shim is rejected with a hint instead of using a shell", () => {
  const dir = join(root, "foreign");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "bw.cmd"), "@ECHO off\r\nC:\\tools\\bw-real.exe %*\r\n");
  assert.throws(() => resolveBwCommand("bw", win(dir)), (error) => error instanceof BwNotFoundError && /BW_CLI_PATH/.test(error.message));
});

test("windows: missing bw gives an install hint", () => {
  assert.throws(
    () => resolveBwCommand("bw", win(join(root, "nothing-here"))),
    (error) => error instanceof BwNotFoundError && /npm\.cmd install -g @bitwarden\/cli/.test(error.message),
  );
});

test("other platforms: .js runs with node, anything else is spawned as is", () => {
  assert.deepEqual(resolveBwCommand("/opt/bw.js", { platform: "linux", env: {} }).args, ["/opt/bw.js"]);
  assert.deepEqual(resolveBwCommand("bw", { platform: "linux", env: {} }), { command: "bw", args: [], path: "bw" });
});
