import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "@playwright/test";
import { dishPhoto } from "../src/lib/commerce/photos";

test("the frontend maps every catalogue dish to one of 46 local illustrations", () => {
  const raw: { name: string }[] = JSON.parse(readFileSync("data/dishes.json", "utf8"));
  const photos = new Set(raw.map((d) => dishPhoto(d.name)));
  assert.equal(photos.size, 46);
  for (const file of photos) assert.ok(existsSync(`public${file}`));
});
