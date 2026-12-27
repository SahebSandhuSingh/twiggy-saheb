# Twiggy API reference

[Overview](../README.md) · [MCP tools](#mcp-tools) · [REST examples](#rest-examples) · [Discovery](#discovery-api) · [Checkout](#cart-and-checkout) · [Identity](#identity-and-access) · [Genie and events](#genie-and-events)

Start the [local services](../README.md#run-locally), then run the [evaluation token example](../README.md#evaluation-credentials) in the same shell to set `BASE` and `TOKEN`. The examples use curl and jq. Use fictional details. All purchases are simulated.

## MCP tools

Connect to `$BASE/mcp` over Streamable HTTP with `Authorization: Bearer <token>` on every request. The direct local endpoint is `http://127.0.0.1:8000/mcp`. A browser session cookie alone cannot call MCP.

The [transport](../backend/mcp_service/server.py) authenticates every request, rejects unexpected origins and serves JSON responses to Streamable HTTP POST requests. Clients can reconnect without losing their carts. The SDK publishes [closed input and output schemas](../backend/mcp_service/schemas.py) through `tools/list`. Tool results contain JSON in both `structuredContent` and text for compatibility. Treat raw results as private because preview responses include the confirmation ID and may contain a browser approval link.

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

### Verify with MCP Inspector

Twiggy has been tested locally with the [official Python SDK](https://github.com/modelcontextprotocol/python-sdk) 1.30.0 using protocol 2025-11-25 and [MCP Inspector](https://github.com/modelcontextprotocol/inspector) CLI 2.13.0. Inspector successfully listed tools, opened R001 and read the cart. To repeat the Inspector check with Node 24, use a private temporary config so the token stays out of the command line.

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

## REST examples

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

Revoke the temporary credential after testing. The final command prunes expired and revoked accounts in the database configured in your local environment.

```sh
curl -fsS -X DELETE "$BASE/api/eval/token" -H "Authorization: Bearer $TOKEN"
unset TOKEN
npm run db:cleanup
```

Revocation takes effect immediately. The separate cleanup command deletes expired or revoked evaluation users and their associated profiles, and prunes old issuance counters. It leaves browser accounts untouched. The Render preset runs cleanup at startup.

## Profile fields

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
| `POST /api/orders/handoff` | Review a private approval link. Linked assistants require the owner’s signed-in browser session. |
| `POST /api/orders/place` | Send `confirmation_id` with the credential used for preview. A successful retry returns the same order ID. |
| `GET /api/orders` | Returns the 20 most recent orders for this account. |
| `GET /api/orders/{id}` | Returns the receipt and chronological status events. |
| `GET /api/orders/{id}/events` | Stream receipt changes with server-sent events. |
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

## Genie and events

[Genie](../backend/genie/chat.py) accepts a signed-in session. `GET /api/genie` restores the thread. `POST /api/genie` accepts `message`, `revision`, optional `review_ref` and `acknowledge_budget`. It streams `working`, `tool`, `scene`, `text` and `done` events. The trace omits raw arguments and confirmation IDs.

PostgreSQL stores up to 16 exchanges per web session, active constraints, choices and the current review. A locked revision prevents simultaneous submissions from applying the same turn twice. A disconnected turn may still finish. Reopen Genie and inspect the cart or order history before repeating a write.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/genie/safety/{scenario}` | Read-only demonstrations for `injection`, `allergy` and `limit` |
| `GET /api/groups` | Inspect the host’s current group invitation |
| `POST /api/groups`, `POST /api/groups/close` | Create or close a 30-minute invitation for one restaurant |
| `POST /api/groups/menu`, `POST /api/groups/add` | Use a guest link to view the menu or contribute within the host’s limit |
| `GET /api/evaluations` | Read the public [saved benchmark](../reports/official.json) |
| `GET /api/audit` | Read up to 100 recent events for the authenticated account within 30 days |
| `GET /api/health` | Check catalogue readiness and whether OAuth is enabled |

The [rate limiter](../backend/audit.py) permits 30 Genie turns and 160 authenticated MCP POST requests per account in each ten-second window. MCP counts initialization and tool requests. Respect the `Retry-After` header on HTTP 429. Checkout events commit with the transaction. Other tool events are recorded on a best-effort basis.

The [group invitation](../backend/groups.py) key travels in the URL fragment and JSON body. Only its digest is stored. Anyone holding the link can add items within the shared limit, with at most 40 contributions per invitation. Closing the invite, emptying the cart, switching restaurants, checking out or changing the host profile invalidates the link. Guest restrictions apply to their own selection. The host's profile and cart limits apply to the full order.
