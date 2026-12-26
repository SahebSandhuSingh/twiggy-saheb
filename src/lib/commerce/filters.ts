import { z } from "zod";
import { allergen, diets } from "../profile";

export const cuisines = [
  "Biryani",
  "Chinese",
  "Desserts",
  "Healthy",
  "North Indian",
  "Seafood",
  "South Indian",
  "Street Food",
] as const;
const term = z
  .string()
  .trim()
  .min(1)
  .max(96)
  .regex(/[a-z0-9]/i);
const number = z
  .union([z.string().regex(/^\d+(?:\.\d+)?$/), z.number()])
  .transform(Number)
  .pipe(z.number().nonnegative());
const integer = number.pipe(z.number().int());
const spice = integer.pipe(z.number().max(5));
const rating = number.pipe(z.number().max(5));
const money = integer.pipe(z.number().max(1000000));
const flag = z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]);
export const filters = z
  .strictObject({
    q: term.optional(),
    dish: term.optional(),
    restaurant: term.optional(),
    cuisine: term.optional(),
    diet: z.enum(diets).optional(),
    veg: flag.optional(),
    exclude: z.array(allergen).max(30).default([]),
    minSpice: spice.default(0),
    maxSpice: spice.default(5),
    minRating: rating.default(0),
    minDishRating: rating.default(0),
    minPrice: money.default(0),
    maxPrice: money.default(1000000),
    maxTotal: money.optional(),
    quantity: integer.pipe(z.number().min(1).max(100)).default(1),
    maxEta: integer.pipe(z.number().max(1440)).optional(),
    openOnly: flag.default(true),
    sort: z.enum(["recommended", "fastest", "rating", "price"]).default("recommended"),
    offset: integer.default(0),
    limit: integer.pipe(z.number().min(1).max(25)).default(20),
  })
  .refine((f) => f.minPrice <= f.maxPrice && f.minSpice <= f.maxSpice, "Invalid filter range");
export type Filters = z.output<typeof filters>;
export function readFilters(params: URLSearchParams) {
  const values: Record<string, unknown> = Object.create(null);
  for (const [key, value] of params) {
    if (key === "exclude") continue;
    if (key in values) return null;
    values[key] = value;
  }
  values.exclude = params.getAll("exclude").flatMap((a) => a.split(","));
  return filters.safeParse(values).data ?? null;
}
const aliases: Record<string, string> = {
  biriyani: "biryani",
  briyani: "biryani",
  biryanis: "biryani",
  panir: "paneer",
  dosas: "dosa",
  dosai: "dosa",
  idly: "idli",
  pulav: "pulao",
  kadhai: "kadai",
  poori: "puri",
  chili: "chilli",
  szechuan: "schezwan",
  sichuan: "schezwan",
  dessert: "desserts",
  vegetarian: "veg",
  chhole: "chole",
  daal: "dal",
  sambhar: "sambar",
};
export function normalize(text: string) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => (Object.hasOwn(aliases, t) ? aliases[t] : t))
    .join(" ");
}
export function matches(query: string | undefined, ...fields: string[]) {
  if (!query) return true;
  const words = normalize(query).split(" ");
  return fields.some((field) => {
    const tokens = normalize(field).split(" ");
    return words.every((word) =>
      tokens.some((t) => t === word || (!/\d/.test(word) && t.startsWith(word))),
    );
  });
}
