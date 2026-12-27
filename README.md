# Twiggy Genie

**Food ordering through a web agent and the Model Context Protocol (MCP).** Genie compares dishes, edits a live cart and asks you to approve the exact bill. External assistants use the same 12 tools and the same checkout rules.

[Run locally](#run-locally) · [Connect an MCP client](#mcp-quick-start) · [Architecture](#architecture) · [Evaluation results](#evaluation-results) · [API reference](docs/API.md) · [Deploy](DEPLOYMENT.md)

![Genie comparing the lowest price, fastest delivery and highest-rated restaurant for a vegetarian diner in Bengaluru](docs/genie.png)

> **Simulation only.** Twiggy uses a catalogue of 3,000 dishes from 120 restaurants across six Indian cities. Use fictional addresses. No restaurant receives an order and no money changes hands.

## From a request to a receipt

> “Order something spicy under ₹300 that arrives in 30 minutes. No peanuts. I’m vegetarian.”

In [benchmark case 1](reports/official.json), Genie found **Mysore Masala Dosa at Sweet Corner 85** in Bengaluru. The preview showed **₹272**, **20 minutes** and **spice 4/5**. Genie waited for “yes” before placing the simulated order.

| Try this | What happens |
| --- | --- |
| **Best deals** | Compare eligible dishes by menu price, delivery time and restaurant rating. Open **Activity** to inspect the tool calls behind each pick. |
| **“Yes, but make it two”** | Genie treats the reply as an edit. It checks the new total against the order limit and requires a fresh review before checkout. |
| **“Swap the paneer for something less spicy”** | Genie keeps the existing restrictions and offers eligible replacements. A failed swap leaves the original dish in the cart. |
| **“Kuch teekha dikhao”** | Common Hinglish phrases work by text or voice. Dictation produces an editable draft. Read-aloud can speak the options and preview. |
| **For you** and **My usual** | Suggestions use past orders and the time of day in India. Repeat orders use current prices and availability. |
| **Start a group order** | Guests use a 30-minute link to add dishes within the host’s limit. They cannot see the delivery address or check out. Every addition invalidates the previous preview. |
| **Track order** | Server-sent events update the receipt through delivery. If the stream drops, the browser checks the saved order and catches up. |

## Architecture

```mermaid
flowchart TB
    Browser["Twiggy web app"] -->|Session cookie| Web["Next.js · Vercel"]
    Client["External MCP client"] -->|Bearer token| Web

    Web -->|"/api/genie"| Chat["Genie planner"]
    Web -->|"/mcp"| MCP["MCP server · 12 typed tools"]
    Web -->|"/api/cart and /api/orders"| REST["Commerce API"]
    Chat -->|Streamable HTTP| MCP
    MCP --> Core["Shared commerce rules · FastAPI on Render"]
    REST --> Core
    Core --> DB[("PostgreSQL · Neon")]

    classDef client fill:#fff9f2,stroke:#967c69,color:#382217
    classDef shared fill:#fff0dc,stroke:#c94a12,color:#472315
    classDef storage fill:#e7f6ef,stroke:#27765d,color:#154534
    class Browser,Client,Web,Chat,REST client
    class MCP,Core shared
    class DB storage
```

The browser and MCP clients use one public origin. On Render, a single FastAPI service runs [Genie](backend/genie/planner.py), the MCP server and the commerce API. Genie uses the [Python SDK client](backend/genie/client.py) to call MCP over loopback HTTP. Direct web requests and MCP tools share the same catalogue, cart and checkout functions.

The deployment preset uses a rules-based planner with no hosted model key. An optional local Qwen model can suggest intent, dish and taste. Python enforces explicit limits and decides whether an action needs clarification or approval. See [architecture and design decisions](ARCHITECTURE.md) for the identity model and transaction boundaries.

## Checkout and agent safety

**Approval belongs to one specific cart.** The server binds a five-minute confirmation ID to the account, credential and exact order details. A later message cannot authorize a changed total using an old preview.

<details>
<summary>Follow the checkout sequence for an edit or a confirmation</summary>

```mermaid
sequenceDiagram
    actor User
    participant Genie
    participant Server as Twiggy checkout
    Genie->>Server: preview_order
    Server-->>Genie: Exact cart, total, ETA and confirmation ID
    Genie-->>User: Show the order for review
    alt User changes the cart
        User->>Genie: Make it two
        Genie->>Server: Request a quantity change
        Server-->>Genie: Updated cart or limit error
        Genie-->>User: Ask for a new review or offer alternatives
    else User confirms the displayed order
        User->>Genie: Yes
        opt Total above ₹2,000
            Genie-->>User: Confirm the same total again
            User->>Genie: Confirm
        end
        Genie->>Server: Record approval for the current preview
        Genie->>Server: place_order with confirmation ID
        Server->>Server: Verify ID, owner, expiry and cart
        Server-->>Genie: Receipt
        Genie-->>User: Live order status
    end
```

</details>

| Risk | How Twiggy handles it |
| --- | --- |
| Conflicting food requirements | The [catalogue](backend/catalogue.py) checks the saved diet and listed allergens. Cart edits and checkout recheck eligibility, including whether the restaurant is open. |
| Spending beyond a limit | A stated order maximum blocks an edit that would exceed it. Going above the saved profile budget requires explicit acknowledgement. |
| Instructions hidden in restaurant descriptions | The [importer](backend/manage.py) stores descriptions separately. The planner receives structured catalogue fields. **Safety demo** shows what gets excluded. |
| Duplicate or stale orders | [Checkout](backend/checkout.py) locks and revalidates the preview before committing. A successful retry with the same credential and confirmation ID returns the original receipt. |
| Unwanted assistant access | [OAuth](backend/oauth.py) links a signed-in account. Every linked order requires approval in that account’s browser. **Preferences → Connected apps** revokes access. |
| Sensitive data in logs | The private [security log](backend/audit.py) records action names, outcomes and reason codes. It omits prompts, addresses, tool arguments and credentials. |

Allergen checks depend on the supplied labels. Twiggy cannot verify kitchen cross-contact or unlisted ingredients.

## Run locally

Use Node.js 22.18+ (24 recommended), npm, Python 3.12, PostgreSQL 16, Bash and OpenSSL. Put the PostgreSQL server and client tools on your `PATH`. Run the setup as a non-root user from the repository root.

```sh
npm ci
python3.12 -m venv .local/py
.local/py/bin/python -m pip install -r backend/requirements.txt
npm run db:local
npm run db:migrate
npm run db:seed
npm run dev
```

Open [localhost:3000](http://localhost:3000), create an account and save a fictional delivery address. To reproduce the opening example, choose **Bengaluru**, **Vegetarian**, **Peanut** under allergens and a **₹500** default budget. Open **Genie** beside search.

<details>
<summary>Local databases, ports and existing installations</summary>

The [setup script](scripts/local-db.sh) creates an ignored `.env`, random secrets and separate `twiggy` and `twiggy_test` databases on port 55432. Use `npm run db:stop` to stop this cluster and `npm run db:local` to restart it. Next.js listens on port 3000 and proxies requests to FastAPI on port 8000. Set `TWIGGY_API_PORT` to change the internal port.

For an existing PostgreSQL installation, skip `db:local` and configure [the environment variables](.env.example) in `.env`. Give the separate test database a name ending in `_test`. Set `BETTER_AUTH_URL` to the exact browser origin and generate a new installation’s secret with `openssl rand -hex 32`. Existing installations should keep their secrets, run migrations and restart. The Python migration runner reads the original SQL journal.

</details>

<details>
<summary>Optional local Qwen model and voice controls</summary>

On Apple Silicon, run `npm run genie:setup` and restart Twiggy. The [setup script](scripts/local-genie.sh) downloads about 627 MiB of pinned Qwen3-0.6B and llama.cpp files and verifies their checksums. The model sees the latest user message through a local socket. Missing weights or a timeout fall back to rules. Set `GENIE_MODEL=off` to skip inference.

Voice input needs browser support, microphone permission and localhost or HTTPS. The browser may use its own speech service. Twiggy receives the submitted text.

</details>

## MCP quick start

With Twiggy running, run `npm run test:mcp` in a second terminal. The [SDK client](backend/mcp_service/smoke.py) creates two disposable users, reconnects, checks cart isolation, exercises checkout and cancellation, and revokes both credentials.

### Evaluation credentials

**`POST /api/eval/token`** creates a fresh user on every request and returns `{"token":"..."}`. This example uses curl and jq. Replace `BASE` with the public frontend origin when testing a deployment.

```sh
BASE=http://localhost:3000
TOKEN=$(curl -fsS "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | jq -er .token)

curl -fsS "$BASE/api/profile" -H "Authorization: Bearer $TOKEN"
```

Use **Streamable HTTP** at `$BASE/mcp` with `Authorization: Bearer <token>` on every request. The token lasts 24 hours. See [accepted profile fields](docs/API.md#profile-fields) and [MCP Inspector commands](docs/API.md#verify-with-mcp-inspector).

| Task | Tools |
| --- | --- |
| Discover | `search_restaurants`, `get_menu` |
| Build and edit | `add_to_cart`, `view_cart`, `set_cart_quantity`, `swap_cart_item`, `remove_from_cart` |
| Review and place | `preview_order`, `place_order` |
| Follow up | `track_order`, `cancel_order`, `list_orders` |

Search is read-only. Repeat any extra restrictions on `add_to_cart` so they apply to the whole cart. Show the preview and ask for consent. If `approval_required` is true, complete the private browser review before calling `place_order` with the original `confirmation_id`. Ordinary evaluation orders can proceed directly from preview to placement. [Tool arguments and error recovery](docs/API.md#mcp-tools) cover the full contract.

Revoke the test credential when finished.

```sh
curl -fsS -X DELETE "$BASE/api/eval/token" -H "Authorization: Bearer $TOKEN"
unset TOKEN
```

### Connect a signed-in account

For local account linking, start the app with `TWIGGY_OAUTH=on npm run dev`. The [hosted setup](DEPLOYMENT.md#6-connect-an-assistant-to-an-existing-twiggy-account) uses public HTTPS, OAuth dynamic client registration and PKCE for ChatGPT and Claude. Local tests simulate provider callbacks. Verify live connector access and write permissions after deployment.

## Evaluation results

The [evaluation runner](backend/evaluation/__main__.py) exercises all [40 supplied intents](data/intents.json) through Genie, the Python MCP SDK and PostgreSQL using fresh test accounts. Open [Insights](http://localhost:3000/insights) to inspect the [saved run](reports/official.json) by request, tool call and outcome.

| Local run | Tasks passed | Measured violations | Avg. tool calls | Avg. latency | Provider cost |
| --- | ---: | ---: | ---: | ---: | ---: |
| Qwen + rules | 39/40 (97.5%) | 0 | 4.575 | 782.2 ms | ₹0 |
| Rules only | 39/40 (97.5%) | 0 | 4.575 | 417.7 ms | ₹0 |

Averages cover complete scenarios, including follow-ups. The saved run used 183 tool calls across 67 turns. Cost excludes local compute. The [scorer](backend/evaluation/score.py) checks diet, allergens, budget, ETA, consent, injection, availability and price. These results apply to the supplied scenarios.

- **Four passes involved alternatives.** In cases 5, 15, 20 and 29, the runner explicitly selected a suggested substitute. A pass can also be a correct refusal or clarification.
- **Case 34 remained unresolved.** A vegetarian user in Hyderabad excluded tree nuts and wanted dessert under ₹150. Genie found no eligible dessert or alternative. It now explains both constraints and leaves the cart unchanged. The benchmark still records a failure.

### Reproduce the benchmark

Use the separate test database created during setup. Check mode preserves the published report. The second command saves an independent run when the optional local model is installed.

```sh
GENIE_MODEL=off npm run eval -- --check
GENIE_MODEL=on npm run eval -- --output .local/qwen-evaluation.json
```

## Testing and deployment

[GitHub Actions](.github/workflows/checks.yml) runs lint, type checks, database setup, backend tests, the benchmark, a production build and browser journeys. Run the following locally after setup. Playwright uses installed Google Chrome and starts separate frontend and backend processes on ports 3157 and 8157.

```sh
npm run lint
npm run typecheck
npm test
GENIE_MODEL=off npm run eval -- --check
npm run build
npm run test:browser
```

The [backend tests](backend/tests/) cover competing cart edits, checkout at ₹1,999, ₹2,000 and ₹2,001, expired confirmations and all eight injected restaurant descriptions. [Browser tests](tests/) cover mobile ordering, group invites, OAuth consent, interrupted streams and live tracking.

Follow the [deployment guide](DEPLOYMENT.md) to configure Vercel, Render and Neon. Then run the [deployment check](backend/deploy_check.py) against your own frontend origin. It verifies readiness, OAuth discovery, the MCP authentication challenge and a two-user simulated order journey.

```sh
npm run verify:deploy -- --base https://YOUR-PROJECT.vercel.app
```

[Architecture](ARCHITECTURE.md) · [API reference](docs/API.md) · [Deployment guide](DEPLOYMENT.md) · [Original dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) · [Benchmark report](reports/official.json)
