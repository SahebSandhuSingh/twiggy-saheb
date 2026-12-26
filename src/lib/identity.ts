import { auth } from "./auth";
import { bearerOwner } from "./evaluation";

export async function requestOwner(headers: Headers) {
  if (headers.has("authorization")) return bearerOwner(headers);
  return (await auth.api.getSession({ headers }))?.user.id;
}
