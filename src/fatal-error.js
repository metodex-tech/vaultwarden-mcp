/** One-line, actionable description of an error that stops the CLI. */
export function describeFatalError(error) {
  const message = error?.message || String(error ?? "unknown error");
  const where = error?.port !== undefined
    ? `${error.address ?? "0.0.0.0"}:${error.port}`
    : undefined;
  switch (error?.code) {
    case "EADDRINUSE":
      return `cannot listen on ${where ?? "the HTTP port"}: the port is already in use. `
        + "Stop the other process or choose another port with VW_HTTP_PORT (and VW_HTTP_HOST).";
    case "EACCES":
      if (error?.syscall === "listen") {
        return `cannot listen on ${where ?? "the HTTP port"}: permission denied. `
          + "Use a port above 1024 via VW_HTTP_PORT or run with the required privileges.";
      }
      return message;
    case "EADDRNOTAVAIL":
      return `cannot listen on ${where ?? "the HTTP address"}: the address is not available on this host. Check VW_HTTP_HOST.`;
    default:
      return message;
  }
}
