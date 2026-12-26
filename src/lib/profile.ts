import { z } from "zod";

export const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export const cityCenters: Record<(typeof cities)[number], [number, number]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};
export const diets = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const allergens = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export const dietLabels = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-vegetarian",
};
export const allergenLabels = {
  dairy: "Dairy",
  egg: "Egg",
  gluten: "Gluten",
  peanut: "Peanut",
  shellfish: "Shellfish",
  soy: "Soy",
  tree_nut: "Tree nuts",
};
const aliases = new Map([
  ["milk", "dairy"],
  ["peanuts", "peanut"],
  ["groundnut", "peanut"],
  ["tree_nuts", "tree_nut"],
  ["eggs", "egg"],
  ["soya", "soy"],
]);
export const allergen = z
  .string()
  .trim()
  .toLowerCase()
  .transform((input) => {
    const value = input.replace(/[- ]+/g, "_");
    return aliases.get(value) ?? value;
  })
  .pipe(z.enum(allergens));

export const evalInput = z.strictObject({
  city: z.enum(cities),
  diet: z.enum(diets),
  allergens: z
    .array(allergen)
    .max(30)
    .transform((items) => [...new Set(items)]),
  budget: z.number().int().min(1).max(1000000).default(500),
});
export const profileInput = evalInput
  .extend({
    budget: evalInput.shape.budget.removeDefault(),
    address: z.string().trim().min(3).max(240),
    point: z
      .strictObject({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .optional(),
  })
  .refine(
    ({ city, point }) => {
      const [lat, lng] = cityCenters[city];
      return (
        !point ||
        (Math.abs(point.latitude - lat) <= 0.45 && Math.abs(point.longitude - lng) <= 0.45)
      );
    },
    { path: ["point"], message: "Choose coordinates in the selected delivery area." },
  );
export type Profile = z.output<typeof profileInput>;
export function profileValues({ city, diet, allergens, address, budget, point }: Profile) {
  const [latitude, longitude] = cityCenters[city];
  return {
    city,
    diet,
    allergens,
    address,
    latitude: point?.latitude ?? latitude,
    longitude: point?.longitude ?? longitude,
    budgetPaise: budget * 100,
  };
}
