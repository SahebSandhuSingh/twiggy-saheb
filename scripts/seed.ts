import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { db, pool } from "../src/lib/db";
import { dishAllergens, dishes, restaurantCopy, restaurants, vegType } from "../src/lib/db/schema";
import { allergens, cities } from "../src/lib/profile";

function readFixture(name: string, checksum: string): unknown {
  const bytes = readFileSync(`data/${name}.json`);
  if (createHash("sha256").update(bytes).digest("hex") !== checksum)
    throw new Error(`Unexpected dataset checksum for ${name}`);
  return JSON.parse(bytes.toString());
}
const restaurantId = z.string().regex(/^R\d{3}$/);
const rating = z.number().min(0).max(5);
const venues = z
  .array(
    z.object({
      id: restaurantId,
      name: z.string(),
      city: z.enum(cities),
      cuisine: z.string(),
      description: z.string(),
      lat: z.number(),
      lng: z.number(),
      rating,
      open_hours: z.string(),
      is_open: z.boolean(),
      price_band: z.number().int().min(1).max(4),
    }),
  )
  .length(120)
  .parse(
    readFixture("restaurants", "4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08"),
  );
const items = z
  .array(
    z.object({
      id: z.string().regex(/^D\d{4}$/),
      restaurant_id: restaurantId,
      name: z.string(),
      veg_type: z.enum(vegType.enumValues),
      jain_friendly: z.boolean(),
      spice_level: z.number().int().min(0).max(5),
      allergens: z.array(z.enum(allergens)),
      price: z.number().int().positive(),
      prep_minutes: z.number().int().positive(),
      rating,
    }),
  )
  .length(3000)
  .parse(readFixture("dishes", "c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23"));
if (
  new Set(venues.map((r) => r.id)).size !== 120 ||
  new Set(items.map((d) => d.id)).size !== 3000 ||
  new Set(venues.map((r) => r.city)).size !== 6 ||
  venues.filter((r) => !r.is_open).length !== 9 ||
  venues.some((r) => items.filter((d) => d.restaurant_id === r.id).length !== 25)
) {
  throw new Error("Catalogue consistency check failed");
}
async function seed() {
  await db.transaction(async (tx) => {
    await tx
      .insert(restaurants)
      .values(
        venues.map((r) => ({
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          rating: r.rating,
          latitude: r.lat,
          longitude: r.lng,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        })),
      )
      .onConflictDoNothing();
    await tx
      .insert(restaurantCopy)
      .values(venues.map((r) => ({ restaurantId: r.id, description: r.description })))
      .onConflictDoNothing();
    for (let i = 0; i < items.length; i += 500) {
      const batch = items.slice(i, i + 500);
      await tx
        .insert(dishes)
        .values(
          batch.map((d) => ({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            pricePaise: d.price * 100,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          })),
        )
        .onConflictDoNothing();
      const links = batch.flatMap((d) =>
        d.allergens.map((allergen) => ({ dishId: d.id, allergen })),
      );
      if (links.length) await tx.insert(dishAllergens).values(links).onConflictDoNothing();
    }
    console.log("Catalogue totals", {
      restaurants: await tx.$count(restaurants),
      dishes: await tx.$count(dishes),
      allergenLinks: await tx.$count(dishAllergens),
    });
  });
}
seed()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
