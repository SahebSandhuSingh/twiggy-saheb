import type { z } from "zod";

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export const unauthorized = () => json({ error: "Authentication required" }, 401);

export async function parseJson<S extends z.ZodType>(request: Request, schema: S) {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    return json({ error: "Expected application/json" }, 415);
  }
  const reader = request.body?.getReader();
  if (!reader) return json({ error: "Expected a JSON body" }, 400);
  const decoder = new TextDecoder();
  let value = "";
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return json({ error: "Request too large" }, 413);
      }
      value += decoder.decode(part.value, { stream: true });
    }
    const parsed = schema.safeParse(JSON.parse(value + decoder.decode()));
    if (!parsed.success)
      return json(
        {
          error: "Invalid profile",
          fields: parsed.error.issues.map((issue) => issue.path.join(".") || "profile"),
        },
        400,
      );
    return parsed.data as z.output<S>;
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
}
