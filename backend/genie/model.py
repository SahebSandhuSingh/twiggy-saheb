"""Optional local language model. The output vocabulary cannot express approval."""

import asyncio
import os
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, ValidationError

MODEL = "Qwen3-0.6B-Q8_0"
REVISION = "23749fefcc72300e3a2ad315e1317431b06b590a"
RUNTIME = Path(".local/llama-b13729/llama-server")
WEIGHTS = Path(".local/qwen3.gguf")


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    action: Literal[
        "suggest", "order", "quantity", "swap", "remove", "usual", "cart", "track", "clarify"
    ]
    dish: str
    taste: Literal["spicy", "mild", "sweet", "light", "any"]


SYSTEM = """Classify the food delivery request. Output JSON only. Understand English and Hinglish.
suggest = find options or ask for a recommendation. order = explicit new order or add.
quantity = change how many. swap = replace an item. remove = delete an item.
usual = repeat a past order. cart = show bill. track = status. clarify = unclear.
dish is the literal requested food name or an empty string. No price, allergens, quantity or venue.
taste refers to desired taste. 'not spicy' is mild, 'teekha' is spicy.
Examples:
make it two -> {"action":"quantity","dish":"","taste":"any"}
what can I eat without nuts -> {"action":"suggest","dish":"","taste":"any"}
paneer ki jagah kuch kam teekha -> {"action":"swap","dish":"","taste":"mild"}
order a dosa now -> {"action":"order","dish":"dosa","taste":"any"}"""


@contextmanager
def runtime():
    """Launch a private local socket. Fallback stays available on unsupported machines."""
    testing = os.getenv("DATABASE_URL") and os.getenv("DATABASE_URL") == os.getenv(
        "TEST_DATABASE_URL"
    )
    if (
        (testing and os.getenv("GENIE_MODEL") != "on")
        or os.getenv("GENIE_MODEL") == "off"
        or not RUNTIME.is_file()
        or not WEIGHTS.is_file()
    ):
        yield None
        return
    with tempfile.TemporaryDirectory(dir=".local", prefix="genie-") as folder:
        path = str(Path(folder).absolute() / "model.sock")
        try:
            proc = subprocess.Popen(
                [
                    str(RUNTIME),
                    "-m",
                    str(WEIGHTS),
                    "--alias",
                    MODEL,
                    "--host",
                    path,
                    "--reasoning",
                    "off",
                    "--parallel",
                    "1",
                    "--ctx-size",
                    "2048",
                    "--sleep-idle-seconds",
                    "180",
                    "--no-webui",
                    "--log-disable",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env={"PATH": os.defpath, "HOME": os.environ.get("HOME", "")},
            )
        except OSError:
            yield None
            return
        try:
            yield path
        finally:
            proc.terminate()
            try:
                proc.wait(4)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


async def propose(path, text):
    if not path:
        return None
    try:
        async with (
            asyncio.timeout(6),
            httpx.AsyncClient(
                transport=httpx.AsyncHTTPTransport(uds=path),
                base_url="http://localhost",
                trust_env=False,
            ) as client,
        ):
            result = await client.post(
                "/v1/chat/completions",
                json={
                    "model": MODEL,
                    "messages": [
                        {"role": "system", "content": SYSTEM},
                        {"role": "user", "content": text},
                    ],
                    "response_format": {
                        "type": "json_schema",
                        "json_schema": {
                            "name": "intent",
                            "strict": True,
                            "schema": Proposal.model_json_schema(),
                        },
                    },
                    "temperature": 0,
                    "max_tokens": 80,
                    "seed": 17,
                },
            )
            result.raise_for_status()
            data = result.json()
            intent = Proposal.model_validate_json(data["choices"][0]["message"]["content"])
            return intent, data.get("usage", {}).get("total_tokens", 0)
    except (
        TimeoutError,
        httpx.HTTPError,
        ValidationError,
        ValueError,
        KeyError,
        TypeError,
        IndexError,
    ):
        return None
