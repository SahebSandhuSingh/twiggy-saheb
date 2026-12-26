# Twiggy Genie

Phase 1 implements account creation, sign-in, sign-out, delivery and dietary profiles, catalogue import and disposable evaluation identities. Search, carts, ordering, the MCP transport and Genie chat are later phases. This is a local prototype. Use fictional delivery details.

## Run locally

Use Node.js 22.18+ (24 recommended), npm, OpenSSL, Bash and PostgreSQL 16 with the server and client tools on your PATH. No cloud account or API key is needed.

```sh
npm ci
npm run db:local
npm run db:migrate
npm run db:seed
npm run dev
```

Open [localhost:3000](http://localhost:3000) and choose **Create an account**. Set a password of at least 10 characters. Select a supported city, enter a delivery address, choose your diet and any listed allergens, and save your budget in whole rupees. Sign out and back in to retrieve the saved profile. The exact origin matters for cookie-backed writes. Use localhost rather than the numeric IP for this configuration.

The local setup creates a private PostgreSQL cluster in the ignored `.local/postgres` directory on 127.0.0.1 port 55432. It creates separate `twiggy` and `twiggy_test` databases and an ignored `.env` with randomly generated secrets. Run `npm run db:stop` to stop this cluster. Run `npm run db:local` to restart it. PostgreSQL tools must run as a non-root user.

For existing databases, skip the local cluster script. Copy `.env.example` to `.env`, configure the two database URLs, set the exact browser origin and generate a fresh secret with `openssl rand -hex 32`. Run migrations and the seed with the application database. Keep the test database disposable and separate, with a database name ending in `_test`. Tests apply migrations and remove test accounts.

## Evaluation credentials

Create a new evaluation account with a single request. The only field in a successful response is `token`. The example uses curl and jq.

```sh
BASE=http://localhost:3000
TOKEN=$(curl -fsS "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -er .token)

curl -fsS "$BASE/api/profile" -H "Authorization: Bearer $TOKEN"
```

Each request creates a fresh account, even with identical input. The opaque token is valid for 24 hours. Its SHA-256 digest is stored in PostgreSQL. The bearer identity resolver is ready for the future `/mcp` route. In Phase 1, verify it through `GET /api/profile`. Evaluation credentials cannot update dietary restrictions or budgets.

```sh
curl -fsS -X DELETE "$BASE/api/eval/token" -H "Authorization: Bearer $TOKEN"
unset TOKEN
npm run db:cleanup
```

Revocation takes effect immediately. The separate cleanup command deletes expired or revoked evaluation users and their associated profiles, and prunes old issuance counters. It leaves browser accounts untouched. Schedule cleanup before opening a permanent public service.

| Input | Accepted values |
| --- | --- |
| diet | `veg`, `jain`, `eggetarian`, `nonveg` |
| allergens | Array of `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`. Use an empty array for none. Unknown values are rejected. |
| city | Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune |
| budget | Whole rupees from 1 to 1,000,000. Defaults to ₹500 for evaluation profiles when omitted. |

The demo stores the typed address for browser users and uses fixed city-centre coordinates for all profiles. Evaluation users receive a city-centre address label. No address geocoding is performed. The database stores prices and budgets in paise. The profile API accepts and returns rupees.

## Identity and access

| Endpoint | Access and effect |
| --- | --- |
| POST /api/auth/sign-up/email | Creates an email/password account and signs in with Better Auth |
| POST /api/auth/sign-in/email | Opens a browser session |
| POST /api/auth/sign-out | Signs out the active browser session |
| GET /api/auth/get-session | Returns the active browser session |
| GET /api/profile | Returns the caller's profile, or a null profile until onboarding. A supplied bearer header takes precedence over cookies. |
| PUT /api/profile | Requires a browser session and matching Origin. Replaces city, address, diet, allergens and budget together. |
| POST /api/eval/token | Issues a new disposable user and token. Shared ceiling of 180 requests per minute. |
| DELETE /api/eval/token | Revokes the presented bearer token |

No profile route accepts a user ID. Browser credentials never carry an evaluation flag supplied by the client. The local sign-in rate limiter shares a per-path bucket because the app does not trust client-supplied IP headers. Revisit trusted proxy configuration for any new deployment. Email verification and password recovery are outside the current prototype.

## Data and tests

The [official dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is under `data/`. The importer checks SHA-256 digests, validates the two catalogue files and inserts missing records in one transaction. It preserves existing rows on a repeat run. The reference import has 120 restaurants, 3,000 dishes and 3,133 allergen links. Original IDs and zero-spice items are preserved. Untrusted restaurant descriptions live in a separate table.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:browser
```

Run these in order. The integration suite migrates the test database. Playwright uses installed Google Chrome and starts the production build on port 3157 against that test database. Screenshots go under `.local/reports/`. The tests cover the 40 profile inputs, authentication, isolation, expiry, revocation, profile persistence, invalid requests and the HTTP evaluation contract. Profile validation is not an end-to-end evaluation of the 40 ordering requests.

To preview the production build locally after stopping the development server, run `npm run start -- --hostname 127.0.0.1` and visit [localhost:3000](http://localhost:3000).
