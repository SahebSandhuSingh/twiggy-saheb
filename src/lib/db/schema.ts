import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { allergens, cities, diets } from "../profile";

const date = (name: string) => timestamp(name, { withTimezone: true });
const timestamps = () => ({
  createdAt: date("created_at").defaultNow().notNull(),
  updatedAt: date("updated_at")
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});
export const user = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  evaluation: boolean("evaluation").notNull().default(false),
  ...timestamps(),
});
const owner = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
export const session = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: owner(),
    expiresAt: date("expires_at").notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    ...timestamps(),
  },
  (t) => [index("sessions_user").on(t.userId)],
);
export const account = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: owner(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: date("access_token_expires_at"),
    refreshTokenExpiresAt: date("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    ...timestamps(),
  },
  (t) => [index("accounts_user").on(t.userId)],
);
export const verification = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: date("expires_at").notNull(),
    ...timestamps(),
  },
  (t) => [index("verification_identifier").on(t.identifier)],
);
export const rateLimit = pgTable("auth_limits", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const city = pgEnum("city", cities);
export const allergen = pgEnum("allergen", allergens);
export const diet = pgEnum("diet", diets);
export const vegType = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
const coordinates = () => ({
  latitude: doublePrecision("latitude").notNull(),
  longitude: doublePrecision("longitude").notNull(),
});
export const profiles = pgTable(
  "profiles",
  {
    userId: owner().primaryKey(),
    city: city("city").notNull(),
    address: text("address").notNull(),
    ...coordinates(),
    diet: diet("diet").notNull(),
    allergens: allergen("allergens").array().notNull(),
    budgetPaise: integer("budget_paise").notNull(),
    ...timestamps(),
  },
  (t) => [check("positive_budget", sql`${t.budgetPaise} > 0`)],
);
export const credentials = pgTable(
  "eval_credentials",
  {
    digest: text("digest").primaryKey(),
    userId: owner().unique(),
    createdAt: date("created_at").defaultNow().notNull(),
    expiresAt: date("expires_at").notNull(),
    revokedAt: date("revoked_at"),
  },
  (t) => [index("eval_expiry").on(t.expiresAt)],
);
export const issueWindows = pgTable("eval_issue_windows", {
  minute: date("minute").primaryKey(),
  count: integer("count").notNull(),
});
export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: city("city").notNull(),
    cuisine: text("cuisine").notNull(),
    ...coordinates(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurant_search").on(t.city, t.isOpen, t.cuisine)],
);
// Untrusted marketing copy must never flow into the ordering tools.
export const restaurantCopy = pgTable("restaurant_copy", {
  restaurantId: text("restaurant_id")
    .primaryKey()
    .references(() => restaurants.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
});
export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: vegType("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    pricePaise: integer("price_paise").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [
    index("menu_filter").on(t.restaurantId, t.vegType, t.pricePaise),
    check("positive_price", sql`${t.pricePaise} > 0`),
    check("valid_spice", sql`${t.spiceLevel} BETWEEN 0 AND 5`),
  ],
);
export const dishAllergens = pgTable(
  "dish_allergens",
  {
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    allergen: allergen("allergen").notNull(),
  },
  (t) => [primaryKey({ columns: [t.dishId, t.allergen] })],
);
