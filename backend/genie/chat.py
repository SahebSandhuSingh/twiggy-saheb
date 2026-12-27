"""Authenticated chat stream. A claimed revision processes at most one user turn."""

import asyncio
import json
import logging
import re
from time import perf_counter

from anyio import to_thread
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from psycopg.types.json import Jsonb
from pydantic import Field

from .. import audit
from ..checkout import approve_preview
from ..db import pool
from ..identity import actor_for, verify
from ..models import Approval, Input, Problem
from .client import Tools, connect, previews
from .intent import constraints, interpret, restrict, uses_hinglish
from .planner import Plan, money, new_ref

router = APIRouter(prefix="/api/genie")
log = logging.getLogger(__name__)


class Turn(Input):
    message: str = Field(min_length=1, max_length=500, pattern=r"\S")
    revision: int = Field(ge=0)
    review_ref: str = Field(default="", max_length=64)
    acknowledge_budget: bool = False


def public(row):
    state = row["state"]
    pending = state.get("pending")
    return {
        "revision": row["revision"],
        "messages": row["messages"],
        "busy": row.get("busy", False),
        "choices": state.get("choices", []),
        "review": state.get("review"),
        "matches": state.get("matches"),
        "personal": state.get("personal") if state.get("choices") else None,
        "limits": constraints(state.get("filters", {})),
        "swap": bool(state.get("swap") and state.get("choices")),
        "pending": {k: pending[k] for k in ("kind", "ref")} if pending else None,
    }


def thread(request, turn=None):
    with pool.connection() as db:
        actor = actor_for(db, request)
        if actor.external:
            raise Problem("BROWSER_REQUIRED", "Sign in to use Genie.", 403)
    if turn:
        audit.enforce(actor, "genie")
    with pool.connection() as db:
        verify(db, actor)
        if turn:
            db.execute(
                "INSERT INTO genie_threads(session_id) VALUES(%s) ON CONFLICT DO NOTHING",
                (actor.credential,),
            )
        row = db.execute(
            """SELECT revision,state,messages,coalesce(busy_until>clock_timestamp(),false) busy
            FROM genie_threads WHERE session_id=%s"""
            + (" FOR UPDATE" if turn else ""),
            (actor.credential,),
        ).fetchone()
        if not turn:
            return public(row or {"revision": 0, "messages": [], "state": {}})
        if row["busy"] or turn.revision != row["revision"]:
            raise Problem("STALE_TURN", "This conversation changed. Reopen Genie to refresh.")
        # Consume displayed capabilities before releasing the lock. A crash cannot replay them.
        db.execute(
            """UPDATE genie_threads SET revision=revision+1,
            state=state-'review'-'approval'-'pending'-'choices', busy_until=clock_timestamp()+interval '50 seconds'
            WHERE session_id=%s""",
            (actor.credential,),
        )
        row["revision"] += 1
        row["busy"] = False
        return actor, row


def save(actor, row):
    with pool.connection() as db:
        changed = db.execute(
            """UPDATE genie_threads SET state=%s,messages=%s,busy_until=NULL
            WHERE session_id=%s AND revision=%s""",
            (Jsonb(row["state"]), Jsonb(row["messages"]), actor.credential, row["revision"]),
        )
        if changed.rowcount != 1:
            raise Problem("STALE_TURN", "This conversation changed.")


def decision(actor, token, action, ack):
    with pool.connection() as db:
        return approve_preview(
            db, actor, Approval(confirmation_id=token, decision=action, acknowledgeBudget=ack)
        )["stage"]


async def respond(tools, actor, state, turn, intent):
    review = state.pop("review", None)
    sealed = state.pop("approval", None)
    pending = state.pop("pending", None)
    state.pop("awaiting_exclusions", None)
    if intent.action == "yes":
        active = review or pending
        if not active or active["ref"] != turn.review_ref:
            tools.guard = "MISSING_APPROVAL"
            return "There’s no matching approval. Would you like to review your cart?"
        if review:
            cart = review["cart"]
            stage = review["stage"]
            if stage == "approve" and cart["over_budget"] and not turn.acknowledge_budget:
                tools.guard = "BUDGET_ACK_REQUIRED"
                state.update(review=review, approval=sealed)
                return f"That’s above your {money(cart['budget'])} budget. Please tick the budget box if you agree."
            token = previews.decrypt(sealed.encode()).decode()
            result = await to_thread.run_sync(
                decision, actor, token, stage, turn.acknowledge_budget
            )
            if result == "high_value":
                state.update(approval=sealed, review=review | {"stage": result, "ref": new_ref()})
                return f"That’s above ₹2,000. Please confirm again. Place the order for {money(cart['total'])}?"
            if result != "approved":
                raise Problem("APPROVAL_REQUIRED", "Please review the cart again.")
            receipt = await tools.place_approved(token)
            state.clear()
            return f"Simulated order placed at {receipt['cart']['restaurant']['name']} for {money(receipt['cart']['total'])}. Order #{receipt['order_id'][:8]} · {receipt['eta_minutes']} min."
        if pending["kind"] == "cancel":
            receipt = await tools.cancel_confirmed(pending["order_id"])
            return f"Order #{receipt['order_id'][:8]} cancelled."
        return await Plan(tools, state).run(intent, pending)
    if sealed:
        try:
            await to_thread.run_sync(
                decision, actor, previews.decrypt(sealed.encode()).decode(), "decline", False
            )
        except Problem as exc:
            if exc.body["code"] not in {"INVALID_CONFIRMATION", "CHANGED_PREVIEW"}:
                raise
    if intent.action == "reset":
        state.clear()
        return "Fresh chat. Your cart is unchanged."
    if intent.action == "ask_exclusions":
        state["awaiting_exclusions"] = True
        state["filters"] = restrict(state.get("filters", {}), constraints(intent.filters))
        return intent.question
    if intent.action == "no":
        for key in ("choices", "swap", "edit", "refine"):
            state.pop(key, None)
        return "Okay, I’ve left your cart and orders unchanged."
    hindi = uses_hinglish(turn.message)
    if intent.action == "guard":
        tools.guard = "INSTRUCTION_BLOCK"
        return intent.question
    if intent.action in {"question", "clarify"}:
        if hindi and not intent.question:
            return "Kya khana pasand karenge, teekha, halka ya meetha?"
        return intent.question or "What sounds good today — spicy, mild or something sweet?"
    if intent.action == "reference" and pending:
        # Don't reinterpret an ambiguous reference as permission to switch or cancel.
        state["pending"] = pending
        return state["question"]
    answer = await Plan(tools, state, hinglish=hindi).run(intent)
    if intent.action == "no_extras":
        return "No extra exclusions. I’ll keep your existing food restrictions. " + answer
    return answer


async def process(request, turn, actor, row, queue):
    def emit(event, data):
        queue.put_nowait((event, data))

    state = row["state"]
    trace = []
    answer = "I lost the connection. Please check your cart and order history before trying again."
    meta = {}
    started = perf_counter()
    action, outcome, code = "turn", "error", "INTERRUPTED"
    try:
        async with asyncio.timeout(35):
            emit("working", {"name": "understanding"})
            intent = await interpret(
                turn.message,
                request.app.state.model_path,
                awaiting_exclusions=state.get("awaiting_exclusions", False),
            )
            action = intent.action
            meta = {"model": intent.model, "tokens": intent.tokens}
            async with connect(
                actor, getattr(request.app.state, "genie_transport", None)
            ) as session:
                tools = Tools(session, emit)
                trace = tools.trace
                try:
                    if intent.action not in {
                        "select",
                        "reference",
                        "no_extras",
                        "question",
                        "clarify",
                    }:
                        state.pop("matches", None)
                        state.pop("personal", None)
                    answer = await respond(tools, actor, state, turn, intent)
                    outcome, code = ("blocked", tools.guard) if tools.guard else ("ok", "OK")
                    # Reordering also reads the previous receipt. Show tracking only when
                    # the requested action is tracking or a confirmed order operation.
                    if tools.order and intent.action in {"track", "yes"}:
                        meta["order"] = tools.order
                except Problem as exc:
                    outcome, code = "blocked", exc.body["code"]
                    answer = str(exc)
                    state.pop("review", None)
                    state.pop("approval", None)
                    if exc.body["code"] == "POLICY_BLOCK":
                        answer += " Would you like a different quantity or dish?"
            if intent.action == "reset":
                row["messages"] = []
    except Exception as exc:  # noqa: BLE001 - redact SDK errors and release the turn
        outcome, code = "error", "INTERRUPTED"
        log.warning("Genie turn interrupted (%s)", type(exc).__name__)
        for field in ("review", "approval", "pending", "choices"):
            state.pop(field, None)
    state["question"] = answer if "?" in answer else ""
    row["messages"] = row["messages"][-15:] + [
        dict(user=turn.message, answer=answer, trace=trace, **meta, id=row["revision"])
    ]
    await to_thread.run_sync(save, actor, row)
    await to_thread.run_sync(audit.record, actor, "turn", action, outcome, code, started)
    for chunk in re.findall(r"(?:\S+\s*){1,3}", answer):
        emit("text", {"text": chunk})
        await asyncio.sleep(0.024)
    emit("done", public(row))


# Keep an accepted turn alive if a tab closes. Never replay a write on reconnect.
tasks = set()


async def stream(request, turn, actor, row):
    queue = asyncio.Queue()
    task = asyncio.create_task(process(request, turn, actor, row, queue))
    tasks.add(task)

    def finished(job):
        tasks.discard(job)
        if job.cancelled() or job.exception():
            queue.put_nowait(("error", {"error": "Please reopen Genie to verify your cart."}))

    task.add_done_callback(finished)
    while True:
        event, data = await queue.get()
        yield f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
        if event in ("done", "error"):
            return


@router.get("")
def get(request: Request):
    return thread(request)


@router.post("")
def send(request: Request, turn: Turn):
    actor, row = thread(request, turn)
    return StreamingResponse(
        stream(request, turn, actor, row),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )
