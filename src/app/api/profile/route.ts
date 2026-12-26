import { appOrigin, auth } from "../../../lib/auth";
import { bearerOwner } from "../../../lib/evaluation";
import { json, parseJson, unauthorized } from "../../../lib/http";
import { readProfile, saveProfile } from "../../../lib/preferences";
import { profileInput } from "../../../lib/profile";

export async function GET(request: Request) {
  const headers = request.headers;
  const userId = headers.has("authorization")
    ? await bearerOwner(headers)
    : (await auth.api.getSession({ headers }))?.user.id;
  if (!userId) return unauthorized();
  return json({ profile: await readProfile(userId) });
}

export async function PUT(request: Request) {
  const headers = request.headers;
  if (headers.has("authorization") || headers.get("origin") !== appOrigin)
    return json({ error: "Only the account owner can edit preferences" }, 403);
  const session = await auth.api.getSession({ headers });
  if (!session) return unauthorized();
  const profile = await parseJson(request, profileInput);
  if (profile instanceof Response) return profile;
  await saveProfile(session.user.id, profile);
  return json({ profile });
}
