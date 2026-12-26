import { json, unauthorized } from "../http";
import { requestOwner } from "../identity";
import { customerFor, getMenu, searchRestaurants } from "./catalogue";
import { readFilters } from "./filters";

export async function catalogueResponse(request: Request, id?: string) {
  const userId = await requestOwner(request.headers);
  if (!userId) return unauthorized();
  const filters = readFilters(new URL(request.url).searchParams);
  if (!filters) return json({ error: "Invalid filters. Check names, values and ranges." }, 400);
  const customer = await customerFor(userId);
  if (!customer) return json({ error: "Complete your food profile first." }, 409);
  if (id === undefined) return json(await searchRestaurants(customer, filters));
  const result = /^R\d{3}$/.test(id) ? await getMenu(customer, id, filters) : null;
  return result ? json(result) : json({ error: "Restaurant unavailable in your city." }, 404);
}
