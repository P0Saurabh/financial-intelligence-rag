/** Structured logs. Never pass the visitor's question or request body here. */
export function logError(event: string, error: unknown, extra: Record<string, string> = {}) {
  const detail = error instanceof Error
    ? { name: error.name, message: error.message.slice(0, 200) }
    : { name: "unknown", message: "" };
  console.error(JSON.stringify({ level: "error", event, ...detail, ...extra }));
}
