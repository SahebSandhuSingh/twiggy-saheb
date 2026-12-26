import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "../../../../lib/auth";

const enabled = new Set([
  "/api/auth/sign-up/email",
  "/api/auth/sign-in/email",
  "/api/auth/sign-out",
  "/api/auth/get-session",
]);
export const { GET, POST } = toNextJsHandler((request) => {
  if (!enabled.has(new URL(request.url).pathname))
    return Promise.resolve(new Response(null, { status: 404 }));
  return auth.handler(request);
});
