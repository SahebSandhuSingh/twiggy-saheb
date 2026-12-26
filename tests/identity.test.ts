import "./setup";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import intents from "../data/intents.json";
import { seed } from "../scripts/catalogue";
import { POST as authenticate } from "../src/app/api/auth/[...all]/route";
import { DELETE, POST } from "../src/app/api/eval/token/route";
import { GET, PUT } from "../src/app/api/profile/route";
import { db, pool } from "../src/lib/db";
import { credentials, profiles, user } from "../src/lib/db/schema";
import { bearerOwner, cleanup } from "../src/lib/evaluation";
import { evalInput } from "../src/lib/profile";

const origin = process.env.BETTER_AUTH_URL as string;
const profile = { city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 };
function request(
  path: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(origin + path, {
    method,
    headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
async function mint(input = profile) {
  const res = await POST(request("/api/eval/token", "POST", input));
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  const data = await res.json();
  expect(Object.keys(data)).toEqual(["token"]);
  return { authorization: `Bearer ${data.token}` };
}
const read = (headers: Record<string, string>) =>
  GET(request("/api/profile", "GET", undefined, headers));
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await seed();
});
afterAll(async () => {
  await pool.end();
});
it("accepts all 40 official profiles and normalises only known aliases", () => {
  expect(intents).toHaveLength(40);
  for (const intent of intents)
    expect(evalInput.parse(intent.profile).budget).toBe(intent.profile.budget ?? 500);
  expect(
    evalInput.parse({ ...profile, allergens: ["Peanuts", "peanut", "Tree Nuts", "milk"] })
      .allergens,
  ).toEqual(["peanut", "tree_nut", "dairy"]);
});
it.each([
  { diet: "vegan" },
  { city: "unserved" },
  { allergens: ["unknown"] },
  { budget: -1 },
  { budget: 1.5 },
  { userId: "other" },
])("rejects invalid input %j", async (invalid) => {
  expect((await POST(request("/api/eval/token", "POST", { ...profile, ...invalid }))).status).toBe(
    400,
  );
});
it("rejects an oversized request and unauthenticated reads", async () => {
  expect((await POST(request("/api/eval/token", "POST", "x".repeat(8193)))).status).toBe(413);
  expect((await read({})).status).toBe(401);
  expect((await read({ authorization: "Bearer not-valid" })).status).toBe(401);
});
it("creates two distinct users, stores only digests and rejects bearer writes", async () => {
  const [first, second] = await Promise.all([mint(), mint()]);
  const ids = await Promise.all([first, second].map((token) => bearerOwner(new Headers(token))));
  expect(ids.every(Boolean)).toBe(true);
  expect(ids[0]).not.toEqual(ids[1]);
  const [record] = await db
    .select()
    .from(credentials)
    .where(eq(credentials.userId, String(ids[0])));
  expect(record.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(record)).not.toContain(first.authorization.slice(7));
  expect(
    (
      await PUT(
        request(
          "/api/profile",
          "PUT",
          { ...profile, diet: "nonveg", address: "Other address" },
          first,
        ),
      )
    ).status,
  ).toBe(403);
  expect((await (await read(first)).json()).profile).toEqual({
    ...profile,
    address: "Bengaluru city centre",
  });
  expect((await DELETE(request("/api/eval/token", "DELETE", undefined, first))).status).toBe(204);
  expect((await read(first)).status).toBe(401);
  expect((await read(second)).status).toBe(200);
  await db
    .update(credentials)
    .set({ expiresAt: sql`now()-interval '1 second'` })
    .where(eq(credentials.userId, String(ids[1])));
  expect((await read(second)).status).toBe(401);
  await cleanup();
  for (const id of ids) expect(await db.$count(profiles, eq(profiles.userId, String(id)))).toBe(0);
});
it("isolates two browser sessions, checks origin and prevents mass assignment", async () => {
  async function register() {
    const response = await authenticate(
      request("/api/auth/sign-up/email", "POST", {
        email: `${randomUUID()}@example.com`,
        name: "Test User",
        password: randomUUID(),
      }),
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toBeTruthy();
    return { cookie, id: (await response.json()).user.id };
  }
  const a = await register(),
    b = await register();
  try {
    const prefs = { ...profile, address: "Example Street 23" };
    const write = (value: unknown, headers = {}) =>
      PUT(request("/api/profile", "PUT", value, { cookie: a.cookie, ...headers }));
    expect((await write(prefs, { origin: "https://wrong.invalid" })).status).toBe(403);
    expect((await write({ ...prefs, userId: b.id })).status).toBe(400);
    expect((await write(prefs)).status).toBe(200);
    expect((await write({ ...prefs, budget: 250 })).status).toBe(200);
    expect((await (await read({ cookie: a.cookie })).json()).profile.budget).toBe(250);
    expect((await (await read({ cookie: b.cookie })).json()).profile).toBeNull();
    expect((await read({ cookie: a.cookie, authorization: "Bearer wrong" })).status).toBe(401);
    await cleanup();
    expect((await read({ cookie: a.cookie })).status).toBe(200);
  } finally {
    for (const { id } of [a, b]) await db.delete(user).where(eq(user.id, id));
  }
});
