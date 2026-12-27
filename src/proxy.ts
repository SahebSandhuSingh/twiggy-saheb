import { type NextRequest, NextResponse } from "next/server";
import { apiOrigin } from "./lib/api-origin";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  return NextResponse.rewrite(apiOrigin() + pathname + search);
}

export const config = {
  matcher: [
    "/api/:path*",
    "/mcp",
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server",
    "/authorize",
    "/register",
    "/token",
    "/revoke",
  ],
};
