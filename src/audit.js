import { appendFileSync } from "node:fs";

/**
 * Audit sink: JSON lines on stderr (the historical interface) and optionally appended
 * to VW_AUDIT_LOG. Entries never contain secret values.
 */
export function createAuditSink({ file, stream = process.stderr, context = {} } = {}) {
  return (entry) => {
    const line = `${JSON.stringify({ ts: new Date().toISOString(), ...context, ...entry })}\n`;
    stream.write(line);
    if (file) {
      try {
        appendFileSync(file, line, { mode: 0o600 });
      } catch {
        stream.write(`${JSON.stringify({ ts: new Date().toISOString(), event: "audit_file_error" })}\n`);
      }
    }
  };
}
