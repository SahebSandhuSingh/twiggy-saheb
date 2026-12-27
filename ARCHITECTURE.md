# Twiggy architecture

Twiggy simulates food delivery in six Indian cities. An order changes records in PostgreSQL. No restaurant, delivery partner or payment provider receives a request.

## One public origin

```mermaid
flowchart TD
  Web[Browser] --> Next[Next.js on Vercel]
  Client[External MCP client] --> Next
  Next -->|API, MCP and OAuth paths| FastAPI[FastAPI on Render]
  FastAPI --> Genie[Genie planner]
  Genie -->|Streamable HTTP on loopback| MCP[MCP SDK server]
  FastAPI -->|/mcp| MCP
  FastAPI -->|REST| Domain[Python commerce rules]
  MCP --> Domain
  Domain --> PG[(PostgreSQL)]
  FastAPI -->|Sessions, grants, threads and audit| PG
```

[Next.js](src/proxy.ts) renders the interface and forwards requests to a server-configured destination. The initial render looks up the Twiggy session using its cookie. Browsers use relative URLs throughout. The public frontend origin is also the OAuth issuer, the approved browser Origin and the base for share and review links. A host header cannot choose the upstream or callback.

[FastAPI](backend/app.py) runs the web API, Genie and the official Python MCP SDK in a single service. The SDK uses stateless Streamable HTTP and returns structured JSON with a text equivalent. Genie connects over HTTP to the same tool definitions on the service's own port. Synchronous database work runs off the asyncio event loop. Each request authenticates independently. Reconnecting does not lose a cart.

## Identity and permissions

| Caller | Credential | Checkout rule |
| --- | --- | --- |
| Browser | Seven-day HttpOnly session cookie, Secure on HTTPS. Writes require the configured Origin. | Review and approve the exact preview. |
| Genie | A short-lived encrypted ticket derived from the session. The browser sees a review reference. | An affirmative turn or button must match the current review. |
| Assistant linked to a web account | Revocable OAuth bearer for the public MCP resource | Every placement needs approval in a browser signed into that same account. |
| Evaluator | Fresh 24-hour bearer issued by the evaluation endpoint | Ordinary simulated orders can use the preview ID directly. Over-budget or high-value orders also require a private review link. |
| Group guest | Expiring invitation link | Can contribute eligible items to the host's cart. The host handles checkout. |

The backend resolves the user from the credential and scopes queries to that owner. It verifies credentials again during sensitive operations. Evaluation and OAuth identities are separate. A browser cookie alone cannot call MCP. The evaluation handoff is a capability link. Anyone who obtains it can review that one test preview. Use fictional data throughout.

[Assistant account linking](backend/oauth.py) uses the SDK's OAuth authorization code flow with dynamic registration and S256 PKCE. Twiggy restricts registration to a single recognized ChatGPT or Claude callback. A signed-in user reviews the provider and requested permissions before consent. A ten-minute pending request becomes a one-use 90-second code. Tokens have one MCP scope. The access token lasts an hour. Refresh rotates both credentials and opens a new 14-day refresh window. Disconnect deletes the grant. The registration metadata is encrypted and token lookups use digests. A rotated credential needs a fresh checkout preview. This implementation targets the two listed callback families. Other clients can use evaluation bearers.

## How Genie decides

1. [Interpret the turn](backend/genie/). Explicit terms establish filters and limits. An optional local model can propose intent and taste. The hosted preset uses deterministic parsing. Neither path generates executable queries.
2. Read the current cart and conversation revision. When a change has no clear target, ask one question. A restaurant switch, relaxed hard limit or uncertain substitution needs a decision. Preserve the pending choices so replies such as “the second one” have a reference.
3. [Call the tools](backend/mcp_service/tools.py) for eligible candidates and edits. The planner has a nine-call limit and a 35-second deadline per turn. Restaurant copy is stored separately and excluded from model input. Dish IDs refer to rows the server loads and checks.
4. Stream activity and results to the browser. Save state by session and revision. A stale turn cannot approve a newer cart. A disconnected client can reload persisted state. A repeat order adds dishes sequentially, so an interrupted repeat can leave a partial cart for review.

## Food rules and transactions

The seed verifies file checksums, IDs and distribution across 120 restaurants and 3,000 dishes. Structured catalogue fields drive eligibility. Check the account diet, listed allergens, additional exclusions, availability, quantity, price and ETA on the server. User restrictions can tighten the saved profile. A stated maximum is a hard limit. A profile budget also filters discovery and requires acknowledgement for an overage. Travel is Haversine distance at 20 km/h rounded up, plus preparation time. Only the dataset's listed allergens are known. There is no guarantee about kitchen cross-contact.

[Cart edits](backend/cart.py) lock the owner's cart and compare versions. A failed swap preserves the original. [Checkout](backend/checkout.py) uses a database record because a model can forget an edit and an HTTP client can retry.

- Preview creates an opaque ID, saves its digest, owner, credential, exact snapshot and five-minute expiry, and supersedes older previews.
- The first approval acknowledges any overage. Totals above ₹2,000 require a second approval of that same total. The assistant approval URL uses a different secret in a URL fragment and cannot place the order.
- Placement locks the cart and preview, rechecks ownership, expiry, approvals, eligibility and snapshot equality. One transaction saves the receipt, records the initial event, consumes the preview and clears the cart. Retrying the same successful placement with the same credential returns the original receipt.
- [Tracking](backend/orders.py) reconciles timestamps at 0, 10, 35, 65 and 95 seconds. Each read catches up after sleep. Cancellation during PLACED or ACCEPTED is terminal. Server-sent events update the interface and stored history survives restarts.

## Operating the demo

[Startup](backend/serve.py) validates configuration, acquires the migration transaction lock, applies immutable SQL migrations, seeds missing rows and cleans up expired records. The web service becomes ready after that transaction commits. PostgreSQL owns durable state. There is no separate worker, Redis, cron job or persistent application disk. No migration runs during a Vercel or Render build.

[Audit](backend/audit.py) keeps account-scoped actions and outcomes. Per-user rate windows limit Genie and MCP requests. Sign-up, sign-in and assistant registration use shared throttles, which can affect concurrent demos. The public Insights benchmark reads a saved report. See [the evaluation instructions](README.md#reproduce-the-benchmark) to generate new measurements.

This is a competition demo. Limits include cold starts, one application instance, an intentionally public evaluation endpoint, no email recovery and no real payment flow. Before handling real customer data, design a verified identity and recovery process, edge abuse protection, retention and restore procedures, and an independently reviewed checkout and provider integration.
