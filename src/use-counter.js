import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { VaultError } from "./vault.js";

const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 3_000;
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(sleepCell, 0, 0, ms);
}

function stateError() {
  return new VaultError("state_error", "The use_secret counter state could not be read or written.");
}

function memoryBackend() {
  const counts = new Map();
  const key = (id, field) => `${id}\u0000${field}`;
  return {
    update(id, field, fn) {
      const next = fn(counts.get(key(id, field)) ?? 0);
      if (next !== undefined) counts.set(key(id, field), next);
      return next;
    },
  };
}

/**
 * File-backed counters shared by every process using the same file (e.g. one
 * stdio process per SSH connection). Each update is a read-modify-write under
 * a lock directory, written atomically via a temp file and rename.
 */
function fileBackend(file) {
  const lockDir = `${file}.lock`;

  function lock() {
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    for (;;) {
      try {
        mkdirSync(lockDir);
        return;
      } catch (error) {
        if (error?.code !== "EEXIST") throw stateError();
      }
      try {
        if (Date.now() - statSync(lockDir).mtimeMs > LOCK_STALE_MS) {
          rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) throw stateError();
      sleepSync(10);
    }
  }

  function read() {
    let raw;
    try {
      raw = readFileSync(file, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") return { version: 1, counts: {} };
      throw stateError();
    }
    try {
      const state = JSON.parse(raw);
      if (!state || typeof state.counts !== "object" || state.counts === null) throw new Error("bad state");
      return state;
    } catch {
      // Fail closed: a corrupt file must not silently reset every counter.
      throw stateError();
    }
  }

  function write(state) {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  }

  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  } catch {
    throw stateError();
  }

  return {
    update(id, field, fn) {
      lock();
      try {
        const state = read();
        const current = Number(state.counts[id]?.[field] ?? 0);
        const next = fn(Number.isFinite(current) ? current : Number.POSITIVE_INFINITY);
        if (next !== undefined) {
          state.counts[id] = { ...(state.counts[id] ?? {}), [field]: next };
          state.updatedAt = new Date().toISOString();
          try {
            write(state);
          } catch {
            throw stateError();
          }
        }
        return next;
      } finally {
        rmSync(lockDir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * Counters for use_secret maxUses. In memory by default; persisted to `file`
 * when given. All operations are synchronous so a check-and-reserve cannot
 * interleave with another call in the same process.
 */
export function createUseCounter({ file } = {}) {
  const backend = file ? fileBackend(file) : memoryBackend();
  return {
    persistent: Boolean(file),
    /** Reserve one use; returns false (and reserves nothing) if `max` is reached. */
    reserve(id, field, max) {
      let ok = false;
      backend.update(id, field, (current) => {
        if (current >= max) return undefined;
        ok = true;
        return current + 1;
      });
      return ok;
    },
    /** Give back a reservation that was never spent (approval denied, error before sending). */
    release(id, field) {
      backend.update(id, field, (current) => (current > 0 ? current - 1 : undefined));
    },
    get(id, field) {
      let value = 0;
      backend.update(id, field, (current) => { value = current; return undefined; });
      return value;
    },
  };
}
