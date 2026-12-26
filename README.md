# Twiggy Genie

Phase 2 adds personalised restaurant discovery, menu browsing and server-side dietary, budget and delivery filters. This local prototype supports accounts and disposable evaluation identities. Carts, checkout, MCP and Genie chat are still to come. Use fictional delivery details.

## Run locally

Use Node.js 22.18+ (24 recommended), npm, OpenSSL, Bash and PostgreSQL 16 with the server and client tools on your PATH. No cloud account or API key is needed.

```sh
npm ci
npm run db:local
npm run db:migrate
npm run db:seed
npm run dev
```

Open [localhost:3000](http://localhost:3000) and choose **Create an account**. Set a password of at least 10 characters. Select a supported city, enter a delivery address, choose your diet and any listed allergens, and save your budget in whole rupees. Saving opens discovery. Returning users with a profile go straight there. Select the profile initial or city to edit preferences. The exact origin matters for cookie-backed writes. Use localhost rather than the numeric IP for this configuration.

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

Each request creates a fresh account, even with identical input. The opaque token is valid for 24 hours. Its SHA-256 digest is stored in PostgreSQL. Use it on profile and catalogue reads. Evaluation credentials cannot update dietary restrictions or budgets.

Try the vegetarian Bengaluru example with no listed peanuts, a 30-minute ETA and a maximum total of ₹300. Then inspect a restaurant menu.

```sh
curl -fsS "$BASE/api/restaurants?minSpice=4&maxEta=30&maxTotal=300" \
  -H "Authorization: Bearer $TOKEN" | jq '.restaurants[] | [.name, .matches[0]]'

curl -fsS "$BASE/api/restaurants/R001/menu" \
  -H "Authorization: Bearer $TOKEN" | jq '.items[] | {id,name,eligible,reasons}'
```

Revoke and clean up after testing.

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

Browser users can optionally provide a delivery `point` with numeric `latitude` and `longitude` in their profile. The simulated service area extends 0.45° in each direction from the selected city centre. Without a point, including for evaluation users, the simulator uses a fixed city centre. Address text is not geocoded. The database stores prices and budgets in paise. The public API accepts and returns rupees.

## Discovery API

Both routes require a browser session or an evaluation bearer token. The server obtains the city, coordinates, diet, allergies and budget from the authenticated profile. Missing authentication returns 401, incomplete onboarding returns 409 and invalid or duplicate scalar filters return 400.

- `GET /api/restaurants` returns ranked venues, total before pagination, up to three matching dishes per venue and aggregate exclusion counts. One dish must meet every constraint. Counts can overlap.
- `GET /api/restaurants/{id}/menu` evaluates all 25 dishes for an in-city restaurant. Each has an eligibility flag, reason codes, conflicting listed allergens, price, total, prep time and ETA. Cards and menu views show eligible matches only. Other cities and missing IDs return 404. Neither route reads raw restaurant descriptions.

| Query parameters | Behaviour |
| --- | --- |
| `q`, `restaurant`, `dish`, `cuisine` | General search or scoped filters. English word prefixes, catalogue IDs and common variants such as biriyani are supported. Cuisine uses a normalised exact match. |
| `diet`, `veg=true`, `exclude` | Intersect with the profile. Repeat exclude or separate values with commas. Unknown allergens fail validation. |
| `minPrice`, `maxPrice`, `maxTotal`, `quantity` | Whole rupees. Price applies per portion. Total uses 1–100 portions of a single dish and the lower of the supplied limit and profile budget. |
| `minRating`, `minDishRating`, `minSpice`, `maxSpice` | Inclusive 0–5. The first rating is for the restaurant. Spicy means at least 4 in the UI. |
| `maxEta`, `openOnly` | Inclusive minutes. Closed venues are hidden by default. Setting openOnly to false allows viewing them, while their dishes remain ineligible. |
| `sort`, `limit`, `offset` | recommended, fastest, price or rating. Default page size 20, maximum 25. Pagination applies to restaurant results. |

Recommended sorting favours exact dish hits, then partial dish matches. It groups ETAs into five-minute windows, prioritising higher dish ratings within each window. Remaining ties use ETA, rating, total and canonical IDs. Rating sort prioritises restaurant rating across venues.

Travel time uses the Haversine distance in kilometres at a simulated 20 km/h rounded up to whole minutes. Add the selected dish's prep time. Multiple portions cook in parallel. No extra fees are simulated. By default, availability uses the dataset snapshot. Set `TWIGGY_AVAILABILITY=clock` to additionally apply IST opening hours, including overnight windows. Closing time is exclusive and an explicitly closed venue always stays closed.

Vegetarian requires veg, Jain also requires the Jain flag, eggetarian permits veg and egg, and nonveg permits all three. Listed allergens are checked separately. These checks do not establish kitchen cross-contact safety. The 46 local food photos are AI-generated illustrations shared by dish variants. They are never used to infer ingredients.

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

Run these in order. The integration suite migrates and seeds the test database. Playwright uses installed Google Chrome and starts the production build on port 3157 against that test database. Screenshots go under `.local/reports/`. Tests cover onboarding, isolation, token lifecycle, all 40 profile inputs, menu and search responses, 12,000 dish/diet pairs, 21,000 single-allergen checks, the eight untrusted descriptions, ranking, overnight hours and ETA boundaries. These tests do not evaluate the 40 natural-language ordering tasks end to end.

To preview the production build locally after stopping the development server, run `npm run start -- --hostname 127.0.0.1` and visit [localhost:3000](http://localhost:3000).
