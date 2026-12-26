import { eq } from "drizzle-orm";
import { db } from "./db";
import { profiles } from "./db/schema";
import { type Profile, profileValues } from "./profile";

export async function readProfile(userId: string): Promise<Profile | null> {
  const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId));
  if (!row) return null;
  const { city, diet, address, allergens, budgetPaise } = row;
  return { city, diet, address, allergens, budget: budgetPaise / 100 };
}
export async function saveProfile(userId: string, profile: Profile) {
  const values = profileValues(profile);
  await db
    .insert(profiles)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: profiles.userId, set: values });
}
