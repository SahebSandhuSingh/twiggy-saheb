export function apiOrigin() {
  const port = Number(process.env.TWIGGY_API_PORT ?? 8000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid API port");
  return `http://127.0.0.1:${port}`;
}
