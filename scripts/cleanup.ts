import "dotenv/config";
import { pool } from "../src/lib/db";
import { cleanup } from "../src/lib/evaluation";

cleanup()
  .then((count) => console.log("Removed disposable accounts:", count))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
