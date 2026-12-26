import type { dishes, profiles, restaurants } from "../db/schema";
import type { Profile } from "../profile";

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect & { allergens: Profile["allergens"] };
export type Customer = Pick<
  typeof profiles.$inferSelect,
  "city" | "latitude" | "longitude" | "diet" | "allergens" | "budgetPaise"
>;
type Point = Pick<Customer, "latitude" | "longitude">;
export function distanceKm(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function delivery(restaurant: Point, customer: Point) {
  const distance = distanceKm(restaurant, customer);
  // Use the unrounded distance for the 20 km/h simulator.
  return {
    distanceKm: Math.round(distance * 100) / 100,
    travelMinutes: Math.ceil((distance * 60) / 20),
  };
}
export function etaMinutes(prepMinutes: number[], travelMinutes: number) {
  return Math.max(0, ...prepMinutes) + travelMinutes;
}
// Passing a clock opts into live IST hours. Omission uses the supplied availability snapshot.
export function isOpen(restaurant: Pick<Restaurant, "isOpen" | "openHours">, clock?: Date) {
  if (!restaurant.isOpen || !clock) return restaurant.isOpen;
  const now = new Date(clock.getTime() + 330 * 60_000);
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const [start, end] = restaurant.openHours.split("-").map((t) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  });
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}
export function permits(diet: Profile["diet"], dish: Pick<Dish, "vegType" | "jainFriendly">) {
  switch (diet) {
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}
export type Restrictions = {
  diet?: Profile["diet"];
  veg?: boolean;
  exclude?: Profile["allergens"];
};
export function foodConflicts(
  customer: Pick<Customer, "diet" | "allergens">,
  dish: Pick<Dish, "vegType" | "allergens" | "jainFriendly">,
  extra: Restrictions = {},
) {
  const blocked = new Set([...customer.allergens, ...(extra.exclude ?? [])]);
  return {
    diet:
      !permits(customer.diet, dish) ||
      !!(extra.diet && !permits(extra.diet, dish)) ||
      !!(extra.veg && dish.vegType !== "veg"),
    allergens: dish.allergens.filter((a) => blocked.has(a)),
  };
}
