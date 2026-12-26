import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "./db";
import { credentials, issueWindows, profiles, user } from "./db/schema";
import { type evalInput, profileValues } from "./profile";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const active = (hash: string) =>
  and(
    eq(credentials.digest, hash),
    isNull(credentials.revokedAt),
    gt(credentials.expiresAt, sql`now()`),
  );

export async function issueToken(profile: z.output<typeof evalInput>) {
  return db.transaction(async (tx) => {
    // A shared atomic ceiling also applies when there's no trustworthy proxy IP.
    const [slot] = await tx
      .insert(issueWindows)
      .values({ minute: sql`date_trunc('minute',now())`, count: 1 })
      .onConflictDoUpdate({
        target: issueWindows.minute,
        set: { count: sql`${issueWindows.count} + 1` },
        setWhere: lt(issueWindows.count, 180),
      })
      .returning();
    if (!slot) return null;
    const userId = randomUUID();
    const token = `tg_eval_${randomBytes(32).toString("base64url")}`;
    await tx.insert(user).values({
      id: userId,
      name: "Evaluation user",
      email: `${userId}@eval.invalid`,
      evaluation: true,
    });
    await tx
      .insert(profiles)
      .values({ userId, ...profileValues({ ...profile, address: `${profile.city} city centre` }) });
    await tx
      .insert(credentials)
      .values({ userId, digest: digest(token), expiresAt: sql`now()+interval '24 hours'` });
    return token;
  });
}
function bearerHash(headers: Headers) {
  const match = /^Bearer (tg_eval_[A-Za-z0-9_-]{43})$/i.exec(headers.get("authorization") ?? "");
  return match ? digest(match[1]) : null;
}
export async function bearerOwner(headers: Headers) {
  const hash = bearerHash(headers);
  if (!hash) return null;
  const [row] = await db.select({ id: credentials.userId }).from(credentials).where(active(hash));
  return row?.id ?? null;
}
export async function revokeToken(headers: Headers) {
  const hash = bearerHash(headers);
  if (!hash) return false;
  const result = await db.update(credentials).set({ revokedAt: sql`now()` }).where(active(hash));
  return result.rowCount === 1;
}
export async function cleanup() {
  return db.transaction(async (tx) => {
    const stale = tx
      .select({ id: credentials.userId })
      .from(credentials)
      .where(or(lt(credentials.expiresAt, sql`now()`), isNotNull(credentials.revokedAt)));
    const removed = await tx
      .delete(user)
      .where(and(eq(user.evaluation, true), inArray(user.id, stale)));
    await tx.delete(issueWindows).where(lt(issueWindows.minute, sql`now()-interval '1 hour'`));
    return removed.rowCount;
  });
}
