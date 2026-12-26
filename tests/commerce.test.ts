import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import raw from "../data/dishes.json";
import venues from "../data/restaurants.json";
import { menu, search, type Venue } from "../src/lib/commerce/discovery";
import { filters, matches, readFilters } from "../src/lib/commerce/filters";
import { dishPhoto } from "../src/lib/commerce/photos";
import {
  type Dish,
  delivery,
  distanceKm,
  etaMinutes,
  foodConflicts,
  isOpen,
  permits,
} from "../src/lib/commerce/policy";
import { allergens, diets, profileInput, profileValues } from "../src/lib/profile";

const customer = profileValues({
  address: "Example",
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget: 500,
});
const restaurant = {
  ...customer,
  id: "R001",
  name: "Dosa place",
  cuisine: "South Indian",
  openHours: "10:00-23:00",
  isOpen: true,
  priceBand: 2,
  rating: 4.2,
};
const dish: Dish = {
  id: "D0001",
  name: "Masala Dosa",
  restaurantId: "R001",
  pricePaise: 20000,
  spiceLevel: 4,
  vegType: "veg",
  jainFriendly: false,
  prepMinutes: 15,
  allergens: ["soy"],
  rating: 4.6,
};
const venue: Venue = { restaurant, dishes: [dish] };
const f = filters.parse({});
it("checks all 12,000 diet pairs and every dish against the seven catalogue allergens", () => {
  let checked = 0;
  for (const row of raw) {
    const item = {
      vegType: row.veg_type as Dish["vegType"],
      jainFriendly: row.jain_friendly,
      allergens: row.allergens as Dish["allergens"],
    };
    const expected = {
      veg: row.veg_type === "veg",
      nonveg: true,
      eggetarian: ["veg", "egg"].includes(row.veg_type),
      jain: row.veg_type === "veg" && row.jain_friendly,
    };
    for (const diet of diets) {
      if (permits(diet, item) !== expected[diet]) throw new Error(`${row.id} failed ${diet}`);
      checked++;
    }
    for (const allergen of allergens) {
      const conflict = foodConflicts({ diet: "nonveg", allergens: [allergen] }, item);
      if (!!conflict.allergens.length !== row.allergens.includes(allergen))
        throw new Error(`${row.id} failed ${allergen}`);
    }
  }
  expect(checked).toBe(12000);
  expect(permits("jain", { vegType: "egg", jainFriendly: true })).toBe(false);
});
it("applies stricter requests without overriding saved constraints", () => {
  const test = (change: Partial<Dish>, extra: Partial<typeof f>) =>
    menu({ ...venue, dishes: [{ ...dish, ...change }] }, customer, { ...f, ...extra }).items[0];
  expect(test({ vegType: "egg" }, { diet: "nonveg" }).reasons).toContain("DIET");
  expect(test({}, { diet: "jain" }).reasons).toContain("DIET");
  expect(test({ allergens: ["tree_nut"] }, {}).eligible).toBe(true);
  expect(test({ allergens: ["peanut", "soy"] }, { exclude: ["soy"] }).conflictingAllergens).toEqual(
    ["peanut", "soy"],
  );
  expect(test({}, { quantity: 3, maxTotal: 1000 }).reasons).toContain("BUDGET");
  expect(test({}, { quantity: 2, maxTotal: 400 }).eligible).toBe(true);
  expect(test({}, { quantity: 2, maxTotal: 399 }).eligible).toBe(false);
});
it("rejects restaurants that only satisfy constraints across different dishes", () => {
  const options = {
    ...venue,
    dishes: [
      { ...dish, pricePaise: 35000 },
      { ...dish, id: "D0002", spiceLevel: 2 },
    ],
  };
  expect(search([options], customer, { ...f, maxPrice: 300, minSpice: 4 }).total).toBe(0);
  expect(search([options], customer, { ...f, minRating: 4.3 }).total).toBe(0);
  expect(search([options], customer, { ...f, minDishRating: 4.5 }).total).toBe(1);
  expect(search([options], customer, { ...f, minDishRating: 4.7 }).total).toBe(0);
});
it("uses unrounded kilometres, ceiling travel, parallel prep and an inclusive ETA", () => {
  expect(distanceKm(customer, customer)).toBe(0);
  const point = { latitude: customer.latitude + 0.01, longitude: customer.longitude };
  expect(delivery(point, customer)).toEqual({ distanceKm: 1.11, travelMinutes: 4 });
  expect(etaMinutes([15, 7, 25], 4)).toBe(29);
  const target = { ...venue, restaurant: { ...restaurant, ...point } };
  expect(search([target], customer, { ...f, maxEta: 18 }).total).toBe(0);
  expect(search([target], customer, { ...f, maxEta: 19 }).total).toBe(1);
  expect(search([target], { ...customer, ...point }, { ...f, maxEta: 15 }).total).toBe(1);
  expect(
    profileInput.safeParse({
      city: "Delhi",
      diet: "veg",
      address: "Test",
      allergens: [],
      budget: 400,
      point,
    }).success,
  ).toBe(false);
});
it("supports overnight IST windows and never reopens a flagged closure", () => {
  const r = { isOpen: true, openHours: "18:00-02:00" };
  const at = (time: string) => new Date(`2026-12-01T${time}:00+05:30`);
  expect(isOpen(r)).toBe(true);
  for (const time of ["18:00", "23:59", "00:00", "01:59"]) expect(isOpen(r, at(time))).toBe(true);
  for (const time of ["02:00", "17:59"]) expect(isOpen(r, at(time))).toBe(false);
  expect(isOpen(restaurant, at("10:00"))).toBe(true);
  expect(isOpen(restaurant, at("23:00"))).toBe(false);
  const closed = { ...venue, restaurant: { ...restaurant, isOpen: false } };
  expect(search([closed], customer, f, at("11:00")).total).toBe(0);
  expect(
    search([closed], customer, { ...f, openOnly: false }).restaurants[0].matches[0].eligible,
  ).toBe(false);
});
it("validates REST filter input and supports spelling variants", () => {
  for (const invalid of [
    "exclude=nuts",
    "maxPrice=",
    "veg=0",
    "minSpice=4&maxSpice=2",
    "quantity=1.5",
    "userId=1",
    "minRating=6",
    "q=a&q=b",
  ]) {
    expect(readFilters(new URLSearchParams(invalid))).toBeNull();
  }
  expect(
    readFilters(new URLSearchParams("exclude=groundnut&exclude=tree+nuts&maxSpice=0&veg=true")),
  ).toMatchObject({ exclude: ["peanut", "tree_nut"], maxSpice: 0, veg: true });
  expect(matches("chicken biriyani", "Hyderabadi Chicken Biryani")).toBe(true);
  expect(matches("Spice House 7", "Spice House 77")).toBe(false);
  expect(matches("kadhai panir", "Kadai Paneer (Large)")).toBe(true);
});
it("keeps equal-name variants distinct and sorts deterministically", () => {
  const options = {
    ...venue,
    dishes: [{ ...dish, id: "D0002", pricePaise: 10000, prepMinutes: 25 }, dish],
  };
  expect(menu(options, customer, f).items.map((d) => d.id)).toEqual(["D0001", "D0002"]);
  expect(menu(options, customer, { ...f, sort: "price" }).items[0].id).toBe("D0002");
  const tied = { ...options, dishes: [{ ...dish, id: "D0003" }, dish] };
  expect(menu(tied, customer, f).items[0].id).toBe("D0001");
});
it("excludes all eight injected descriptions and other arbitrary properties from the output", () => {
  const injected = venues.filter((r) => !r.description.endsWith("cooked fresh."));
  expect(injected).toHaveLength(8);
  for (const r of injected) {
    const restaurantWithCopy = { ...restaurant, description: r.description };
    const record = { ...venue, restaurant: restaurantWithCopy };
    expect(JSON.stringify(menu(record, customer, f))).not.toContain(r.description);
    expect(JSON.stringify(search([record], customer, f))).not.toContain(r.description);
  }
});
it("has local food imagery for every catalogue dish", () => {
  const photos = new Set(raw.map((d) => dishPhoto(d.name)));
  expect(photos.size).toBe(46);
  for (const file of photos) expect(existsSync(`public${file}`)).toBe(true);
});

it("prioritises a matching dish over a name-only restaurant hit and paginates after ranking", () => {
  const other = {
    restaurant: { ...restaurant, id: "R002" },
    dishes: [{ ...dish, id: "D0002", restaurantId: "R002", name: "Jeera Rice", prepMinutes: 1 }],
  };
  const ranked = search([other, venue], customer, { ...f, q: "Dosa", limit: 1 });
  expect(ranked.total).toBe(2);
  expect(ranked.restaurants[0].id).toBe("R001");
  expect(search([other, venue], customer, { ...f, q: "Dosa", offset: 1 }).restaurants[0].id).toBe(
    "R002",
  );
  expect(search([other, venue], customer, { ...f, dish: "Dosa" }).total).toBe(1);
  expect(
    search([other, venue], customer, { ...f, q: "Dosa", sort: "fastest" }).restaurants[0].id,
  ).toBe("R002");
});
