import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "./db";
import { account, rateLimit, session, user, verification } from "./db/schema";

const secret = process.env.BETTER_AUTH_SECRET;
if (!secret || secret.length < 32 || !process.env.BETTER_AUTH_URL)
  throw new Error("Configure BETTER_AUTH_SECRET (32+ characters) and BETTER_AUTH_URL.");
export const appOrigin = new URL(process.env.BETTER_AUTH_URL).origin;
export const auth = betterAuth({
  appName: "Twiggy",
  baseURL: appOrigin,
  secret,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user, session, account, verification, rateLimit },
    transaction: true,
  }),
  emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
  rateLimit: { enabled: true, storage: "database", window: 60, max: 100 },
  advanced: {
    ipAddress: { ipAddressHeaders: process.env.VERCEL ? ["x-vercel-forwarded-for"] : [] },
  },
});
