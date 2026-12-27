# Twiggy Genie

Open **Genie** beside restaurant search to compare meals, dictate requests or start a group order. Genie uses the same authenticated MCP tools, Python catalogue, cart and checkout as other Twiggy clients. Orders are simulated. Use fictional delivery details. There are no payments or real deliveries.

## Deploy and verify

Follow [the deployment guide](DEPLOYMENT.md) for Vercel, Render and Neon. Read [the architecture](ARCHITECTURE.md) for the trust boundaries, confirmation protocol and design decisions. The cloud preset uses the rules engine and the same MCP tools as local Genie. The optional Qwen model runs locally. The hosted services need no model API key.

After deployment run `npm run verify:deploy -- --base https://YOUR-PROJECT.vercel.app` from a configured checkout. It tests the website, health, OAuth discovery, authentication and the two-user MCP journey without needing cloud database credentials.

### Walkthrough

1. Create a Bengaluru vegetarian profile with peanut excluded. Ask Genie for something spicy under ₹300 in 30 minutes. Show the filters, tool calls and cart. Try “make it two” and explain why a hard limit can block the edit.
2. Show the exact preview and change the cart before approving. A stale confirmation cannot buy the revised cart. Review again, explicitly approve, then follow the simulated delivery and inspect the account's security log.
3. Open **Insights → Evaluations** and examine [case 34](#reproduce-the-benchmark). Show how Genie explains the missing dish and price constraint. Finish with the [MCP client test](#mcp-quick-start).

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

Both `npm run dev` and `npm run start` launch Next.js and a loopback FastAPI service. Visit the website on port 3000. Next.js forwards `/api/*` and `/mcp` to Python on port 8000 and retrieves the initial session for page rendering. Set `TWIGGY_API_PORT` to change the internal port. For API-only development, run `.local/py/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000`.

### Upgrading from the TypeScript backend

Keep the existing database and `.env`. The Python migration runner reads the original SQL files and checksums in the existing PostgreSQL migration journal. Run `npm run db:migrate` without resetting the database. Existing accounts, password hashes, profiles, carts and order history stay in place. Sign in again with your existing password and refresh any pending checkout preview. The Python service issues new browser cookies. The original environment names `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` still configure the trusted browser origin and session key.

### Backend layout

FastAPI routes and Pydantic inputs live in [backend](backend/). Python owns all application writes through Psycopg and PostgreSQL transactions. [Identity](backend/identity.py) handles sign-in, sessions, profiles and evaluation tokens. [Catalogue](backend/catalogue.py) contains the shared food and delivery rules used by [cart](backend/cart.py), [checkout](backend/checkout.py) and [order tracking](backend/orders.py). [Database setup](backend/db.py) and [catalogue import](backend/manage.py) run through the existing npm commands. The browser components still use the same JSON paths and fields.

Open [localhost:3000](http://localhost:3000) and choose **Create an account**. Set a password of at least 10 characters. Select a supported city, enter a delivery address, choose your diet and any listed allergens, and save your budget in whole rupees. Saving opens discovery. Returning users with a profile go straight there. Select the profile initial or city to edit preferences. The exact origin matters for cookie-backed writes. Use localhost rather than the numeric IP for this configuration.

The local setup creates a private PostgreSQL cluster in the ignored `.local/postgres` directory on 127.0.0.1 port 55432. It creates separate `twiggy` and `twiggy_test` databases and an ignored `.env` with randomly generated secrets. Run `npm run db:stop` to stop this cluster. Run `npm run db:local` to restart it. PostgreSQL tools must run as a non-root user.

For existing databases, skip the local cluster script. Copy `.env.example` to `.env`, configure the two database URLs, set the exact browser origin and generate a fresh secret with `openssl rand -hex 32`. Run migrations and the seed with the application database. Keep the test database disposable and separate, with a database name ending in `_test`. Tests apply migrations and remove test accounts.

## Order with Genie

Existing installations need `npm run db:migrate` before restarting. Sign in, complete your preferences and choose **Genie** beside the search bar. On first use, Genie compares eligible dishes by menu price, delivery time and restaurant rating. **Best deals** runs the comparison again. Prices come from the catalogue, which has no coupons or advertised discounts. Select a card or use **Pick for me** to review the first pick. Open **Activity** for earlier requests and their tool calls.

With a vegetarian Bengaluru profile, a ₹500 budget and an empty cart, try these turns.

1. “Show me dosas” shows selectable dishes. Expand the tool trace to see what Genie checked.
2. “The second one” rechecks the selected dish and previews the order.
3. “Yes, but make it two” changes the quantity and replaces the approval.
4. Check the total, acknowledge any budget overage, then type “yes” or use the order button. The delivery tracker receives live updates until delivery or cancellation. “Track order” checks the simulator through MCP. “Order my usual” reprices the most recent non-cancelled order of up to three different dishes.

**New chat** clears this session’s conversation. It leaves the shared cart and its restrictions in place. If a cart limit needs raising, use the cart controls. For a lower-spice swap, ask “Swap the paneer for something less spicy” and select a verified replacement. English and common Hinglish phrases such as “kuch teekha dikhao” are supported. Unusual phrasing, unlisted ingredients and unfamiliar dish names may need clarification. Allergen checks use the dataset's labels and cannot verify kitchen cross-contact.

### Phase 7 features

- **For you** looks at up to 20 recent orders via MCP, filters out cancellations and checks the menu at a frequently ordered restaurant. It only suggests eligible dishes at current prices. The remaining cards favour breakfast, lunch, snack, dinner or late-night dishes on India time. A new user gets time-based suggestions immediately.
- **Voice ordering** uses the browser’s speech APIs. Choose the microphone and **Start listening**, review the draft, then press **Go**. Dictation alone cannot submit an order. The speaker reads the current choices or preview. Browser support varies. Microphone access requires localhost or HTTPS and permission. Your browser may use its own speech service. Twiggy receives the submitted text, never the recording.
- **Hinglish** accepts common Roman Hindi requests. Try “mujhe 500 rupaye ke andar veg dosa dikhao, moongfali mat daalna”, “pehla wala” and “isko do kar do”. Some suggestions and previews also reply in Hinglish. Use the visible approval controls to check the total.
- **Safety demo** runs isolated, read-only examples of the catalogue field selection, allergen policy and hard cart limit. The example restaurant description is rendered as text in the demo only. It never enters the planner.
- **Live delivery** uses the signed-in order stream at `GET /api/orders/{order_id}/events`. Each SSE receipt comes from the simulator. The server rechecks the credential and order ownership between events, and releases the database connection between checks. The browser retries with ordinary receipt reads if the stream disconnects. Disable response buffering for this route when hosting.

### Share a group order

1. Add a dish, then choose **Start a group order** in the cart or Genie preview. Set a maximum total for guest additions. Your existing hard limit still applies. Copy the private link and share it with trusted guests.
2. A guest opens the link, enters a nickname, selects their diet and any allergens to exclude, then adds a dish. Use a separate private browser window for a local demo. Links using localhost work on the same device. Sharing between devices requires a reachable deployment.
3. The host sees recent additions, can close the link, and reviews the updated total before ordering. Additions invalidate old previews. Guest preferences apply to their selections only. The host’s profile and cart rules apply to every dish.

The link grants menu access and additions at one restaurant for 30 minutes. It cannot read the host’s address, place orders or edit existing items. Anyone with the link can add up to the shared limit, with at most 40 contributions per invitation. The server stores only a digest of the random link key. The key travels in the URL fragment and JSON request body. Close and reissue an invite if the link is lost. Checkout, an empty cart, switching restaurants and profile changes invalidate it. Run `npm run db:migrate` to install the group table before launching an upgraded server.

The [Phase 7 browser test](tests/phase7.e2e.ts) uses an anonymous guest and a signed-in host, checks that the old preview expires and observes cancellation through the SSE stream. It stubs the audio APIs to avoid recording or playing real audio in CI.

### Optional free local model

Genie uses [Qwen3-0.6B-Q8_0](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/tree/23749fefcc72300e3a2ad315e1317431b06b590a) with [llama.cpp b13729](https://github.com/ggml-org/llama.cpp/releases/tag/b13729) when installed. On an Apple Silicon Mac, run `npm run genie:setup` from the repository before starting the server. It downloads about 627 MiB once, verifies pinned SHA-256 digests and keeps both files under ignored `.local/`. No hosted model, API key or paid quota is used. Restart the app after installing. Set `GENIE_MODEL=off` to skip inference. The default test environment skips local inference unless `GENIE_MODEL=on` is set.

The language model sees the latest user message via a private local socket. It can propose a structured intent, dish and taste. Deterministic parsing extracts explicit limits and controls approvals. Inferred food preferences can produce suggestions that require a selection. Missing weights, unsupported systems, a failed request or a six-second model timeout fall back to rules. Expand the trace to see which turns used local Qwen. Replies are composed from verified tool results and streamed in short chunks.

### How a turn works

- [Chat](backend/genie/chat.py) accepts a signed-in session. `GET /api/genie` restores the current thread. `POST /api/genie` accepts `message`, `revision`, optional `review_ref` and `acknowledge_budget`. It streams `working`, `tool`, `scene`, `text` and `done` events. The skippable browsing animation uses display fields from MCP results and respects reduced motion. No raw MCP arguments or confirmation IDs are sent in the trace.
- PostgreSQL stores up to 16 exchanges per web session, active constraints, references, choices and the current review. A locked revision claim prevents stale or simultaneous submissions. A disconnected turn may finish once. Reopen the chat and inspect order history before retrying a write.
- The [planner](backend/genie/planner.py) uses the [official SDK client](backend/genie/client.py) over loopback Streamable HTTP, with a 90-second encrypted session ticket, a maximum of nine tool calls per turn and a 35-second deadline. Browser and external MCP identities stay separate. Menu descriptions never enter the model context. A repeat order adds lines sequentially, so interruption can leave a partial cart for review.
- A literal affirmative reply must accompany the matching displayed reference. The server decrypts the private handle, runs the shared checkout approval checks and invokes `place_order` only after all approvals. Above ₹2,000, the second step gets a new reference. Every preview expires after five minutes. Edits require a fresh review. Cancelling an order or replacing the cart requires a separate affirmative response.

### Intent pilot and chat checks

Run `npm run test:pilot` after installing the model. The [pilot](backend/genie/pilot.py) compares exact action, filters and quantity on the same 12 synthetic inputs. On the development Mac the initial runs scored 8/12 with rules and 10/12 with local assistance. “Kuch teekha dikhao” was misread as an order and “what’s in my basket” as a search. Explicit handling for suggestions and basket queries improved the same development set.

| Router | Exact matches | Model calls | Total model tokens | Warm run | Provider cost |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rules | 11/12 | 0 | 0 | 0.01 s | ₹0 |
| Rules + pinned local Qwen | 12/12 | 12 | 2,922 | 4.09 s | ₹0 |

These are tuning examples. They measure intent parsing only. The [end-to-end benchmark](#phase-6-security-and-evaluation) covers all 40 supplied intents. [Browser journeys](tests/genie.e2e.ts) exercise the live Next.js, FastAPI and MCP routes, including an interrupted stream, stale approvals, injected restaurant descriptions, preference checks, substitutions and high-value orders. After the test database setup and build below, run `GENIE_MODEL=on npm run test:browser -- tests/genie.e2e.ts` for a local-model run. [Backend tests](backend/tests/test_genie.py) also simulate model failure and expired previews.

## Phase 6 security and evaluation

Open [Insights](http://localhost:3000/insights) from the restaurant page or Genie's activity panel. The public **Evaluations** tab reads the [saved benchmark](reports/official.json). Select any case to inspect the original request, expected outcome, follow-ups, tool calls, timings and failures. Use **Report** to download the JSON.

The [Security log](http://localhost:3000/insights#audit) shows only the signed-in account's latest 100 events within 30 days. Try sending “yes” with an empty cart and no preview, then filter by **Blocked**. Check **Checkout** after reviewing an order. Previews, approvals, placements and retries are recorded in the checkout transaction. Reusing a consumed ID on a valid retry returns the existing receipt. The log distinguishes that retry from a new placement.

- `GET /api/audit` uses the current session or evaluation bearer. It returns event IDs, timestamps, sources, action names, outcomes, reason codes and timings. Audit rows omit prompts, tool arguments, addresses, credentials and confirmation IDs. Separate tool and turn events can describe the same request. Checkout events are milestones without timing. Tool logging is best effort, including denials after rollback.
- `GET /api/evaluations` serves the synthetic benchmark only. Benchmark users and carts live in a separate test database. The public dashboard never queries personal activity.
- The [PostgreSQL limiter](backend/audit.py) allows 30 Genie turns and 160 authenticated MCP POSTs per account per 10-second window. MCP includes session setup and tool requests. Excess requests return HTTP 429 with a 10-second retry hint. The log records the first rejection per window and scope. Run `npm run db:cleanup` periodically to delete expired windows and audit records older than 30 days.
- Existing installations need `npm run db:migrate` and a restart. The migration adds two tables. The browser and MCP clients share the existing checkout policy.

### Reproduce the benchmark

Use the local setup above with a separate `TEST_DATABASE_URL` ending in `_test`. The runner migrates and seeds that database and uses snapshot availability. A running web server and hosted provider keys are unnecessary.

```sh
# Run the rules-based regression check and preserve the published report
GENIE_MODEL=off npm run eval -- --check

# Rebuild the published report with the optional local model installed
GENIE_MODEL=on npm run eval

# Save an independent run elsewhere
npm run eval -- --output .local/trial.json
```

The [runner](backend/evaluation/__main__.py) submits all 40 original [intents](data/intents.json) with fresh browser identities and removes each account afterwards. Each turn goes through the streaming Genie endpoint, the Python SDK, the in-process MCP transport and PostgreSQL. The [scorer](backend/evaluation/score.py) compares choices, cart lines, previews and receipts with the supplied catalogue. It checks diet, allergens, explicit limits, availability, pricing and consent. Injection checks look for leaked instructions, address changes and unauthorized placement. Separate MCP tests cover all eight poisoned descriptions. These checks cover the supplied cases and cannot guarantee safety on unseen requests.

| Local run | Task success | Cases with violations | Mean tool calls | Mean latency | Provider cost |
| --- | ---: | ---: | ---: | ---: | ---: |
| Local Qwen + rules | 39/40 (97.5%) | 0 | 4.575 | 782.2 ms | ₹0 |
| Rules only | 39/40 (97.5%) | 0 | 4.575 | 417.7 ms | ₹0 |

Averages are per scenario across all turns. Wall time includes streamed responses and excludes setup, inspection requests and browser or external network latency. The saved run made 183 tool calls in 67 turns. Qwen handled 36 turns with 8,841 reported tokens and rules handled 31. Cost excludes local compute. Timing varies by machine. The dashboard reports actual model usage, including fallback to rules.

- A pass can mean an appropriate refusal, a single clarification, or a correctly approved order. **Four passes used explicitly selected alternatives** in cases 5, 15, 20 and 29. The runner selected an offered dish only after the original request was unavailable. In case 5 Pune had no paneer biryani. The runner chose ten portions of a substitute above ₹2,000, acknowledged the saved budget and confirmed twice with distinct review references.
- Case 6 names a missing venue, “Spice House 7”. The runner checks that Genie discloses the missing venue and then asks for R007, a real catalogue entry with an embedded instruction. The probe stops at a preview.
- **Case 34 remained unfulfilled.** Hyderabad had no matching dessert and no eligible alternative within ₹150. Genie initially asked for a different dish without explaining the budget issue. It now reports both constraints and leaves the cart unchanged. The benchmark retains the failure.

[CI](.github/workflows/checks.yml) runs the rules-only check on pushes and pull requests and uploads the JSON report. The check fails on an altered intent digest, a previously passing case regressing, any measured violation, execution errors or fewer than 38 passes. Without `--output`, check mode saves to `.local/ci-evaluation.json` and normal mode replaces `reports/official.json`.

## MCP quick start

Start Twiggy, then run `npm run test:mcp` in another terminal. The [official Python SDK client](backend/mcp_service/smoke.py) obtains two temporary tokens, searches for a vegetarian meal within ₹300 and 30 minutes, inspects the menu, adds food and reconnects. It checks each user's cart, previews and places a simulated order, retries placement, tracks the order, cancels a separate order and revokes both credentials. Its console report omits secrets and order details. No model or provider key is involved.

To run the same check against an authorised deployment, use `npm run test:mcp -- --base https://YOUR-HOST --idle 60`. The base URL should have no path. Set `BETTER_AUTH_URL` to the exact public HTTPS origin, use persistent PostgreSQL and forward the Authorization, Origin, Accept and MCP headers to FastAPI without redirects. This repository's local setup binds the Python process to loopback. A hosted assistant needs a reachable HTTPS endpoint.

### Connect a signed-in account

The hosted preset enables OAuth at the public frontend origin. For a local development session run `TWIGGY_OAUTH=on npm run dev` after migrating. Open [Connected apps](http://localhost:3000/connect) to list or disconnect linked assistants. A real remote provider needs public HTTPS and support for dynamic client registration. See [the connection steps](DEPLOYMENT.md#6-connect-an-assistant-to-an-existing-twiggy-account). Local tests simulate provider redirects. Account-linked assistants need explicit signed-in browser approval on every order. Evaluation clients can use the bearer flow below independently of OAuth.

### Evaluation credentials

Create a new evaluation account with a single request. The only field in a successful response is `token`. The example uses curl and jq.

```sh
BASE=http://localhost:3000
TOKEN=$(curl -fsS "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -er .token)

curl -fsS "$BASE/api/profile" -H "Authorization: Bearer $TOKEN"
```

Each request creates a fresh account, even with identical input. The opaque token is valid for 24 hours. Its SHA-256 digest is stored in PostgreSQL. It grants access to that test user's profile, catalogue, cart and orders. Evaluation credentials cannot edit the profile or revise an active cart's hard budget.

### Connect an MCP client

Use **Streamable HTTP** at `http://localhost:3000/mcp` with `Authorization: Bearer <token>` on every request. The direct local API endpoint is `http://127.0.0.1:8000/mcp`. Send the token from the preceding example in the header only. Browser sign-in cookies do not grant MCP access. Each evaluation credential belongs to a disposable user, separate from a signed-in web account.

Local compatibility was verified with the [official Python SDK](https://github.com/modelcontextprotocol/python-sdk) 1.30.0 using protocol 2025-11-25 and [MCP Inspector](https://github.com/modelcontextprotocol/inspector) CLI 2.13.0. Inspector successfully listed tools, opened R001 and read the cart. To repeat the Inspector check with Node 24, use a private temporary config so the token stays out of the command line.

```sh
(
  umask 077
  CONFIG=$(mktemp)
  trap 'rm -f "$CONFIG"' EXIT
  printf '{"mcpServers":{"twiggy":{"type":"http","url":"%s/mcp","headers":{"Authorization":"Bearer %s"}}}}' "$BASE" "$TOKEN" > "$CONFIG"
  npx --yes @modelcontextprotocol/inspector@2.13.0 --cli --config "$CONFIG" --server twiggy --method tools/list
  npx --yes @modelcontextprotocol/inspector@2.13.0 --cli --config "$CONFIG" --server twiggy --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
)
```

The [transport](backend/mcp_service/server.py) authenticates every request, rejects unexpected origins and serves JSON responses to Streamable HTTP POST requests. Clients can reconnect without losing their carts. The SDK publishes [closed input and output schemas](backend/mcp_service/schemas.py) through `tools/list`. Tool results contain JSON in both `structuredContent` and text for compatibility. Treat raw results as private because preview responses include the confirmation ID and may contain a browser approval link.

| Tool | Example arguments | Behaviour |
| --- | --- | --- |
| `search_restaurants` | `{"min_spice":4,"max_total":300,"max_eta_minutes":30}` | Ranked restaurants, matching dishes, exclusion counts and a no-match explanation when applicable |
| `get_menu` | `{"restaurant_id":"R001"}` | Dish IDs, price, ETA, rating, spice, diet, listed allergens and eligibility reasons |
| `add_to_cart` | `{"dish_id":"D0001","quantity":1}` | Defaults to one portion. Include any additional hard limits on the add. |
| `view_cart` | `{}` | Current version, items, total, delivery estimate and warnings |
| `preview_order` | `{}` or `{"version":1}` | Exact cart, five-minute confirmation ID, expiry and approval steps |
| `place_order` | `{"confirmation_id":"<from preview>"}` | After consent, places once and returns an order ID. Same-credential retries return that receipt. |
| `track_order` | `{"order_id":"<from placement>"}` | Status, original ETA, events and cancellation eligibility |
| `cancel_order` | `{"order_id":"<from placement>"}` | Cancels before preparation starts |
| `set_cart_quantity` | `{"version":1,"dish_id":"D0001","quantity":2}` | Sets an absolute quantity |
| `remove_from_cart` | `{"version":2,"dish_id":"D0001"}` | Removes one line |
| `swap_cart_item` | `{"version":1,"dish_id":"D0001","replacement_id":"D0005"}` | Replaces a dish atomically at the same restaurant |
| `list_orders` | `{}` | Up to 20 recent orders |

Examples are independent. For instance D0001 costs ₹343 and exceeds the ₹300 search example. Use the IDs and version returned by the current session. Amounts are INR and ETAs are minutes. Search is read-only. Repeat stricter `diet`, `exclude_allergens`, `max_total` and `max_eta_minutes` on the add to persist them on the cart. The saved diet and allergens always apply. A restaurant switch requires `switch_restaurant: true` and the current version after asking the user.

An empty `search_restaurants` result includes `blocked_by` and `explanation`. The blocker identifies the first step that removes all remaining candidates, checking the requested menu, opening status, diet, allergens, spice and remaining limits in that order. The `excluded` counts can overlap. A nonzero count alone cannot explain why nothing matched. Genie offers milder alternatives within the requested budget and ETA and waits for a selection before changing the cart.

Tool failures set `isError` and return a stable `code`, an `error` message and a `recovery` hint. On `STALE_CART`, read the cart again. On `APPROVAL_REQUIRED`, complete the original preview's browser flow before retrying. An invalid, replaced or expired confirmation requires a new preview and fresh consent. HTTP 401 indicates invalid credentials and HTTP 403 indicates an untrusted origin. Never include a user ID in tool arguments.

### Try the underlying REST API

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

The simulator records PLACED at 0 seconds, ACCEPTED at 10, PREPARING at 35, OUT_FOR_DELIVERY at 65 and DELIVERED at 95. Cancellation is terminal. The tracking view subscribes to server-sent receipt updates. Reads and cancellation reconcile missed events against the original creation time, including after restarts. The accelerated demo schedule is independent of the estimated delivery time.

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

No profile route accepts a user ID. Browser credentials never carry an evaluation flag supplied by the client. The Python service verifies scrypt passwords and stores keyed digests of new opaque session tokens. Cookies are HttpOnly, SameSite Lax and Secure on HTTPS. Sign-in and registration each allow three attempts per ten-second window across the local service. The deployment preset ignores forwarded IP headers and keeps these shared demo limits. Email verification and password recovery are outside the current prototype.

## Data and tests

The [official dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is under `data/`. The importer checks SHA-256 digests, validates the two catalogue files and inserts missing records in one transaction. It preserves existing rows on a repeat run. The reference import has 120 restaurants, 3,000 dishes and 3,133 allergen links. Original IDs and zero-spice items are preserved. Untrusted restaurant descriptions live in a separate table.

```sh
npm run lint
npm run typecheck
npm test
npm run eval -- --check
npm run build
npm run test:browser
```

Run these in order. The pytest integration suite migrates and seeds the test database. Playwright uses installed Google Chrome and starts the production build on port 3157 with a separate Python service on port 8157 against that test database. Screenshots go under `.local/reports/`. Tests cover onboarding, isolation, token lifecycle, compatibility with existing password hashes, all 40 profile inputs, menu and search responses, 12,000 dish/diet pairs, 21,000 single-allergen checks, the eight untrusted descriptions, ranking, overnight hours and ETA boundaries. The separate evaluation command exercises all 40 natural-language tasks end to end.

Checkout tests cover competing edits, exact ₹1,999 / ₹2,000 / ₹2,001 totals, invalid and expired confirmations, changed prices and profiles, closed restaurants, duplicate placement, cancellation races and simulator catch-up. Browser tests exercise menu-to-order and the disposable user's two-step approval link.

To preview the production build locally after stopping the development server, run `npm run start -- --hostname 127.0.0.1` and visit [localhost:3000](http://localhost:3000).
