# Twiggy Genie

Phase 3 adds a persistent cart, order review, simulated checkout, tracking and cancellation to personalised restaurant discovery. Use fictional delivery details. There are no payments or real deliveries. The remote MCP server and Genie chat are planned for later phases.

## Run locally

Use Python 3.12, Node.js 22.18+ (24 recommended), npm, OpenSSL, Bash and PostgreSQL 16 with the server and client tools on your PATH. No cloud account or API key is needed.

```sh
npm ci
python3.12 -m venv .local/py
.local/py/bin/python -m pip install -r backend/requirements.txt
npm run db:local
npm run db:migrate
npm run db:seed
npm run dev
```

Both `npm run dev` and `npm run start` launch Next.js and a loopback FastAPI service. Visit the website on port 3000. Next.js forwards `/api/*` to Python on port 8000 and retrieves the initial session for page rendering. Set `TWIGGY_API_PORT` to change the internal port. For API-only development, run `.local/py/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000`.

### Upgrading from the TypeScript backend

Keep the existing database and `.env`. The Python migration runner reads the original SQL files and checksums in the existing PostgreSQL migration journal. Run `npm run db:migrate` without resetting the database. Existing accounts, password hashes, profiles, carts and order history stay in place. Sign in again with your existing password and refresh any pending checkout preview. The Python service issues new browser cookies. The original environment names `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` still configure the trusted browser origin and session key.

### Backend layout

FastAPI routes and Pydantic inputs live in [backend](backend/). Python owns all application writes through Psycopg and PostgreSQL transactions. [Identity](backend/identity.py) handles sign-in, sessions, profiles and evaluation tokens. [Catalogue](backend/catalogue.py) contains the shared food and delivery rules used by [cart](backend/cart.py), [checkout](backend/checkout.py) and [order tracking](backend/orders.py). [Database setup](backend/db.py) and [catalogue import](backend/manage.py) run through the existing npm commands. The browser components still use the same JSON paths and fields.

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

Each request creates a fresh account, even with identical input. The opaque token is valid for 24 hours. Its SHA-256 digest is stored in PostgreSQL. It grants access to that test user's profile, catalogue, cart and orders. Evaluation credentials cannot edit the profile or revise an active cart's hard budget.

Try the vegetarian Bengaluru example with no listed peanuts, a 30-minute ETA and a maximum total of ₹300. Then inspect a restaurant menu.

```sh
curl -fsS "$BASE/api/restaurants?minSpice=4&maxEta=30&maxTotal=300" \
  -H "Authorization: Bearer $TOKEN" | jq '.restaurants[] | [.name, .matches[0]]'

curl -fsS "$BASE/api/restaurants/R001/menu" \
  -H "Authorization: Bearer $TOKEN" | jq '.items[] | {id,name,eligible,reasons}'
```

To try checkout, use a fresh token from the example above and the default catalogue snapshot. D0001 is a ₹343 vegetarian dosa from R001. The example sends the current cart version with each edit, places a simulated order after review and fetches the receipt.

```sh
twiggy_request() {
  endpoint="$1"
  shift
  curl -fsS "$BASE/api/$endpoint" -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' "$@"
}
VERSION=$(twiggy_request cart | jq -er .version)
CART=$(twiggy_request cart -d "{\"action\":\"add\",\"version\":$VERSION,\"dishId\":\"D0001\"}")
PREVIEW=$(twiggy_request orders/preview -d "$(echo "$CART" | jq -c '{version}')")
echo "$PREVIEW" | jq .cart
```

After reviewing the displayed cart, confirm and fetch the receipt.

```sh
ORDER=$(twiggy_request orders/place -d "$(echo "$PREVIEW" | jq -c '{confirmation_id}')")
twiggy_request "orders/$(echo "$ORDER" | jq -er .id)" | jq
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

## Cart and checkout

Open a menu and select **Add**. Use the cart to adjust quantities, swap dishes, review the delivery address and confirm the bill. Select the history icon to reopen a receipt. Signed-in browser writes require a matching Origin. All amounts in the API are in rupees.

| Endpoint | Behaviour |
| --- | --- |
| `GET /api/cart` | Returns the caller's version, items, applicable constraints, price, ETA and eligibility issues. |
| `POST /api/cart` | Send the current `version` and an `action`. Use `add` or `set` with `dishId` and `quantity` from 1 to 100. Add defaults to one. Use `swap` with `dishId` and `replacementId`, `remove` with `dishId`, or `clear` for the entire cart. |
| `POST /api/orders/preview` | Send `version` to receive a cart snapshot, `confirmation_id`, `expiresAt` and an optional `approval_url`. |
| `POST /api/orders/approve` | Browser session plus `confirmation_id` and `decision` of `approve`, `high_value` or `decline`. Send `acknowledgeBudget: true` on the first approval if over budget. A bearer caller may only decline here. |
| `POST /api/orders/place` | Send `confirmation_id` with the credential used for preview. A successful retry returns the same order ID. |
| `GET /api/orders` | Returns the 20 most recent orders for this account. |
| `GET /api/orders/{id}` | Returns the receipt and chronological status events. |
| `POST /api/orders/{id}/cancel` | Cancels during PLACED or ACCEPTED. Repeating a successful cancellation returns the cancelled receipt. |

One restaurant per cart. Confirm a switch before retrying an add with `switchRestaurant: true`. A stale write returns HTTP 409 with `STALE_CART` and the latest cart. Failed swaps preserve the original. An add can tighten `constraints` with `diet`, `exclude`, `maxEta` or `maxTotal`. They apply to the whole cart until emptied. Only the signed-in owner can use the `limit` action to revise `maxTotal` or remove it with `null`. The default profile budget filters discovery. If quantities or multiple items push the bill over it, checkout requires explicit acknowledgement. An explicit order limit blocks the edit.

The five-minute preview belongs to one account and credential. A new preview, cart edit, profile update or decline invalidates it. Placement locks the cart and preview and checks current availability, diet, allergens, address, prices, ETA and totals against the snapshot. One transaction saves the receipt and initial event, consumes the preview and empties the cart. Each browser checkout requires approval after review. Totals **above ₹2,000** require another approval of that same total.

Ordinary evaluation orders support preview followed by placement. For over-budget or high-value test orders, open the returned `approval_url` in a browser, complete the review and then call placement with the original credential and confirmation ID. The URL fragment holds a short-lived secret for this preview. The browser submits it to `POST /api/orders/handoff`. Anyone with this link can view and approve or decline that test preview. The link cannot place an order and contains no bearer token. This flow demonstrates possession only. Real accounts use signed-in browser approval.

The simulator records PLACED at 0 seconds, ACCEPTED at 10, PREPARING at 35, OUT_FOR_DELIVERY at 65 and DELIVERED at 95. Cancellation is terminal. The tracking view polls every 2.5 seconds. Reads and cancellation reconcile missed events against the original creation time, including after restarts. The accelerated demo schedule is independent of the estimated delivery time.

## Identity and access

| Endpoint | Access and effect |
| --- | --- |
| POST /api/auth/sign-up/email | Creates an email/password account and opens a seven-day browser session |
| POST /api/auth/sign-in/email | Opens a browser session |
| POST /api/auth/sign-out | Signs out the active browser session |
| GET /api/auth/get-session | Returns the active browser session |
| GET /api/profile | Returns the caller's profile, or a null profile until onboarding. A supplied bearer header takes precedence over cookies. |
| PUT /api/profile | Requires a browser session and matching Origin. Replaces city, address, diet, allergens and budget together. |
| POST /api/eval/token | Issues a new disposable user and token. Shared ceiling of 180 requests per minute. |
| DELETE /api/eval/token | Revokes the presented bearer token |

No profile route accepts a user ID. Browser credentials never carry an evaluation flag supplied by the client. The Python service verifies scrypt passwords and stores keyed digests of new opaque session tokens. Cookies are HttpOnly, SameSite Lax and Secure on HTTPS. Sign-in and registration each allow three attempts per ten-second window across the local service. Revisit trusted proxy configuration and rate limits before public deployment. Email verification and password recovery are outside the current prototype.

## Data and tests

The [official dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is under `data/`. The importer checks SHA-256 digests, validates the two catalogue files and inserts missing records in one transaction. It preserves existing rows on a repeat run. The reference import has 120 restaurants, 3,000 dishes and 3,133 allergen links. Original IDs and zero-spice items are preserved. Untrusted restaurant descriptions live in a separate table.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:browser
```

Run these in order. The pytest integration suite migrates and seeds the test database. Playwright uses installed Google Chrome and starts the production build on port 3157 with a separate Python service on port 8157 against that test database. Screenshots go under `.local/reports/`. Tests cover onboarding, isolation, token lifecycle, compatibility with existing password hashes, all 40 profile inputs, menu and search responses, 12,000 dish/diet pairs, 21,000 single-allergen checks, the eight untrusted descriptions, ranking, overnight hours and ETA boundaries. These tests do not evaluate the 40 natural-language ordering tasks end to end.

Checkout tests cover competing edits, exact ₹1,999 / ₹2,000 / ₹2,001 totals, invalid and expired confirmations, changed prices and profiles, closed restaurants, duplicate placement, cancellation races and simulator catch-up. Browser tests exercise menu-to-order and the disposable user's two-step approval link.

To preview the production build locally after stopping the development server, run `npm run start -- --hostname 127.0.0.1` and visit [localhost:3000](http://localhost:3000).
