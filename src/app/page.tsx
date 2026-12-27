import { cookies } from "next/headers";
import { apiOrigin } from "../lib/api-origin";

import Account from "./account";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ preferences?: string }>;
}) {
  const jar = await cookies();
  const cookie = jar.get("__Host-twiggy_session") ?? jar.get("twiggy_session");
  const response = cookie
    ? await fetch(`${apiOrigin()}/api/auth/get-session`, {
        headers: { cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}` },
        cache: "no-store",
        redirect: "error",
      })
    : null;
  if (response && !response.ok) throw new Error("Session service unavailable");
  const session = await response?.json();
  const viewer = session
    ? {
        name: session.user.name,
        email: session.user.email,
        profile: session.profile,
        connectionsEnabled: session.connectionsEnabled,
      }
    : null;
  return <Account viewer={viewer} editing={(await searchParams).preferences === "edit"} />;
}
