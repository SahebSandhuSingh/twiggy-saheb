import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { dishes, profiles, restaurants } from "../db/schema";
import { menu, search, type Venue } from "./discovery";
import type { Filters } from "./filters";
import type { Customer, Dish } from "./policy";

export async function customerFor(userId: string) {
  const [customer] = await db
    .select({
      city: profiles.city,
      latitude: profiles.latitude,
      longitude: profiles.longitude,
      diet: profiles.diet,
      allergens: profiles.allergens,
      budgetPaise: profiles.budgetPaise,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId));
  return customer;
}
// The catalogue contains at most 500 items per city. One query fetches the typed fields
// needed by the policy, with no marketing text or user-provided destination in the output.
async function loadVenues(city: Customer["city"], restaurantId?: string) {
  const rows = await db
    .select({
      restaurant: restaurants,
      dish: dishes,
      allergens: sql<
        Dish["allergens"]
      >`array(select a.allergen::text from dish_allergens a where a.dish_id = ${dishes.id} order by a.allergen)`,
    })
    .from(restaurants)
    .innerJoin(dishes, eq(dishes.restaurantId, restaurants.id))
    .where(
      and(eq(restaurants.city, city), restaurantId ? eq(restaurants.id, restaurantId) : undefined),
    );
  const venues = new Map<string, Venue>();
  for (const { restaurant, dish, allergens } of rows) {
    let venue = venues.get(restaurant.id);
    if (!venue) {
      venue = { restaurant, dishes: [] };
      venues.set(restaurant.id, venue);
    }
    venue.dishes.push({ ...dish, allergens });
  }
  return [...venues.values()];
}
function simulationClock() {
  return process.env.TWIGGY_AVAILABILITY === "clock" ? new Date() : undefined;
}
export async function searchRestaurants(customer: Customer, filters: Filters) {
  return search(await loadVenues(customer.city), customer, filters, simulationClock());
}
export async function getMenu(customer: Customer, id: string, filters: Filters) {
  const [venue] = await loadVenues(customer.city, id);
  return venue ? menu(venue, customer, filters, simulationClock()) : null;
}
