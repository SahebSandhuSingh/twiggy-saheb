import "dotenv/config";
import { pool } from "../src/lib/db";
import { seed } from "./catalogue";

seed()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
