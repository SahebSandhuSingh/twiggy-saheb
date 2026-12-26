import { headers } from "next/headers";
import { auth } from "../lib/auth";
import { readProfile } from "../lib/preferences";
import Account from "./account";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ preferences?: string }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  const viewer = session
    ? {
        name: session.user.name,
        email: session.user.email,
        profile: await readProfile(session.user.id),
      }
    : null;
  return <Account viewer={viewer} editing={(await searchParams).preferences === "edit"} />;
}
