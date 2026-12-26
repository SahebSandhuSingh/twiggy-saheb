import "dotenv/config";

const url = process.env.TEST_DATABASE_URL;
if (!url || url === process.env.DATABASE_URL || !new URL(url).pathname.endsWith("_test")) {
  throw new Error("Tests need a separate TEST_DATABASE_URL ending in _test.");
}
export const testUrl = url;
