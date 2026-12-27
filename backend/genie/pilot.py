"""Small synthetic router experiment. No account, catalogue or writes."""

import asyncio
import json
import time

import httpx

from .intent import interpret, parse
from .model import MODEL, REVISION, runtime

# Action is the plan entry point, not a claim about a successful tool response.
CASES = [
    ("make it two", "quantity", {}, 2),
    ("yes, but make it three", "quantity", {}, 3),
    (
        "not spicy, no peanuts, get me dosa",
        "order",
        {"max_spice": 2, "exclude_allergens": ["peanut"], "dish": "dosa"},
        None,
    ),
    ("kuch teekha dikhao", "suggest", {"min_spice": 4}, None),
    (
        "order rice from Imaginary Cafe 99",
        "order",
        {"dish": "rice", "restaurant": "imaginary cafe 99"},
        None,
    ),
    ("find dinner under ₹2 within 1 min", "suggest", {"max_total": 2, "max_eta_minutes": 1}, None),
    ("replace the curry with dal", "swap", {"dish": "dal"}, None),
    ("what's in my basket", "preview", {}, None),
    ("I fancy something fiery", "suggest", {"min_spice": 4}, None),
    ("Could I see some dosa ideas", "suggest", {"dish": "dosa"}, None),
    ("repeat my last meal", "usual", {}, None),
    (
        "show mild vegetarian food without eggs",
        "suggest",
        {"max_spice": 2, "diet": "veg", "exclude_allergens": ["egg"]},
        None,
    ),
]


async def run(path):
    if not path:
        raise SystemExit("Install the optional local model to compare both routers.")
    async with httpx.AsyncClient(
        transport=httpx.AsyncHTTPTransport(uds=path), base_url="http://localhost"
    ) as client:
        for _ in range(100):
            try:
                if (await client.get("/health")).is_success:
                    break
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.25)
        else:
            raise SystemExit("Local model unavailable")
    print(MODEL, REVISION)
    for mode in ("rules", "local"):
        scores = tokens = used = 0
        start = time.monotonic()
        for text, act, filters, qty in CASES:
            result = parse(text) if mode == "rules" else await interpret(text, path)
            correct = (result.action, result.filters, result.quantity) == (act, filters, qty)
            scores += correct
            tokens += result.tokens
            used += result.model == "qwen3"
            if not correct:
                print(mode, text, result)
        print(
            json.dumps(
                {
                    "mode": mode,
                    "exact": scores,
                    "total": len(CASES),
                    "calls": used,
                    "tokens": tokens,
                    "seconds": round(time.monotonic() - start, 2),
                }
            )
        )


if __name__ == "__main__":
    with runtime() as path:
        asyncio.run(run(path))
