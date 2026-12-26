import { type Filters, matches, normalize } from "./filters";
import {
  type Customer,
  type Dish,
  delivery,
  etaMinutes,
  foodConflicts,
  isOpen,
  type Restaurant,
} from "./policy";

export type Venue = { restaurant: Restaurant; dishes: Dish[] };
export function describeVenue(r: Restaurant, customer: Customer, clock?: Date) {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    priceBand: r.priceBand,
    openHours: r.openHours,
    isOpen: isOpen(r, clock),
    ...delivery(r, customer),
  };
}
type Listing = ReturnType<typeof describeVenue>;
export type Reason =
  | "CITY"
  | "CLOSED"
  | "DIET"
  | "ALLERGEN"
  | "BUDGET"
  | "PRICE"
  | "ETA"
  | "SPICE"
  | "RATING"
  | "SEARCH";
export function assess(dish: Dish, venue: Listing, customer: Customer, f: Filters) {
  const reasons: Reason[] = [];
  const conflicts = foodConflicts(customer, dish, f);
  const eta = etaMinutes([dish.prepMinutes], venue.travelMinutes);
  const totalPaise = dish.pricePaise * f.quantity;
  if (venue.city !== customer.city) reasons.push("CITY");
  if (!venue.isOpen) reasons.push("CLOSED");
  if (conflicts.diet) reasons.push("DIET");
  if (conflicts.allergens.length) reasons.push("ALLERGEN");
  if (
    totalPaise > customer.budgetPaise ||
    (f.maxTotal !== undefined && totalPaise > f.maxTotal * 100)
  )
    reasons.push("BUDGET");
  if (dish.pricePaise < f.minPrice * 100 || dish.pricePaise > f.maxPrice * 100)
    reasons.push("PRICE");
  if (f.maxEta !== undefined && eta > f.maxEta) reasons.push("ETA");
  if (dish.spiceLevel < f.minSpice || dish.spiceLevel > f.maxSpice) reasons.push("SPICE");
  if (venue.rating < f.minRating || dish.rating < f.minDishRating) reasons.push("RATING");
  if (
    !matches(f.q, venue.name, venue.cuisine, venue.id, dish.name, dish.id) ||
    !matches(f.restaurant, venue.name, venue.id) ||
    !matches(f.dish, dish.name, dish.id) ||
    (f.cuisine && normalize(f.cuisine) !== normalize(venue.cuisine))
  )
    reasons.push("SEARCH");
  return {
    id: dish.id,
    name: dish.name,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    allergens: dish.allergens,
    spiceLevel: dish.spiceLevel,
    price: dish.pricePaise / 100,
    quantity: f.quantity,
    total: totalPaise / 100,
    rating: dish.rating,
    prepMinutes: dish.prepMinutes,
    etaMinutes: eta,
    eligible: reasons.length === 0,
    reasons,
    conflictingAllergens: conflicts.allergens,
  };
}
export type Item = ReturnType<typeof assess>;
function relevance(item: Item, f: Filters) {
  const text = f.dish ?? f.q;
  if (!text) return 0;
  if (normalize(item.name) === normalize(text) || matches(text, item.id)) return 2;
  return Number(matches(text, item.name));
}

function compare(a: Item, b: Item, f: Filters) {
  const eta = a.etaMinutes - b.etaMinutes;
  const rating = b.rating - a.rating;
  const price = a.total - b.total;
  // Treat nearby estimates as comparable. A one-minute difference shouldn't
  // always beat a better-rated dish within the same five-minute window.
  const recommended =
    relevance(b, f) - relevance(a, f) ||
    Math.ceil(a.etaMinutes / 5) - Math.ceil(b.etaMinutes / 5) ||
    rating;
  const primary = { recommended, fastest: eta, price, rating }[f.sort];
  return primary || eta || rating || price || a.id.localeCompare(b.id);
}
export function menu(venue: Venue, customer: Customer, f: Filters, clock?: Date) {
  const restaurant = describeVenue(venue.restaurant, customer, clock);
  const items = venue.dishes
    .map((d) => assess(d, restaurant, customer, f))
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || compare(a, b, f));
  return { restaurant, items, matchingCount: items.filter((d) => d.eligible).length };
}
export type Menu = ReturnType<typeof menu>;

export function search(venues: Venue[], customer: Customer, f: Filters, clock?: Date) {
  const excluded: Partial<Record<Reason, number>> = {};
  const results = venues.flatMap((venue) => {
    if (venue.restaurant.city !== customer.city) return [];
    const { restaurant, items } = menu(venue, customer, f, clock);
    const candidates = items.filter((item) => {
      if (
        item.eligible ||
        (!f.openOnly && item.reasons.length === 1 && item.reasons[0] === "CLOSED")
      )
        return true;
      for (const reason of item.reasons) {
        if (!item.reasons.includes("SEARCH") || reason === "SEARCH")
          excluded[reason] = (excluded[reason] ?? 0) + 1;
      }
      return false;
    });
    if (!candidates.length) return [];
    return [{ ...restaurant, matchingCount: candidates.length, matches: candidates.slice(0, 3) }];
  });
  results.sort(
    (a, b) =>
      Number(b.isOpen) - Number(a.isOpen) ||
      (f.sort === "rating" ? b.rating - a.rating : 0) ||
      compare(a.matches[0], b.matches[0], f) ||
      a.id.localeCompare(b.id),
  );
  return {
    city: customer.city,
    budget: Math.min(customer.budgetPaise / 100, f.maxTotal ?? Infinity),
    quantity: f.quantity,
    total: results.length,
    offset: f.offset,
    restaurants: results.slice(f.offset, f.offset + f.limit),
    excluded,
  };
}
export type Results = ReturnType<typeof search>;
