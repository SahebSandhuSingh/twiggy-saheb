import { issueToken, revokeToken } from "../../../../lib/evaluation";
import { json, parseJson, unauthorized } from "../../../../lib/http";
import { evalInput } from "../../../../lib/profile";

export async function POST(request: Request) {
  const profile = await parseJson(request, evalInput);
  if (profile instanceof Response) return profile;
  const token = await issueToken(profile);
  if (!token) return json({ error: "Token limit reached. Try again in a minute." }, 429);
  return json({ token });
}
export async function DELETE(request: Request) {
  return (await revokeToken(request.headers))
    ? new Response(null, { status: 204 })
    : unauthorized();
}
