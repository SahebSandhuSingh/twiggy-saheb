// Used by the Next proxy and server components only. Never derive the destination from a request.
export function apiOrigin() {
  const configured = process.env.TWIGGY_API_ORIGIN?.trim();
  if (configured) {
    const url = new URL(configured);
    const local = ["localhost", "127.0.0.1"].includes(url.hostname) && !process.env.VERCEL;
    if (
      (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error("TWIGGY_API_ORIGIN must be the bare HTTPS backend origin");
    }
    return url.origin;
  }
  if (process.env.VERCEL) throw new Error("Set TWIGGY_API_ORIGIN to the Render service URL");
  const port = Number(process.env.TWIGGY_API_PORT ?? 8000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid API port");
  return `http://127.0.0.1:${port}`;
}
