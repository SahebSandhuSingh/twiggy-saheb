"""Tool adapters call the same transactional functions as the web API."""

from collections.abc import Callable
from dataclasses import dataclass
from uuid import UUID

from pydantic.alias_generators import to_camel
from starlette.datastructures import QueryParams

from .. import cart, catalogue, checkout, models, orders
from ..db import pool
from ..identity import profile_for, verify
from . import schemas as s


def explain_search(result, profile, args):
    if result["total"]:
        return "No restaurants on this page. Use a smaller offset."
    diet = min(
        profile["diet"],
        args.diet or "nonveg",
        "veg" if args.veg else "nonveg",
        key=models.DIETS.index,
    )
    label = {
        "jain": "Jain-friendly",
        "veg": "vegetarian",
        "eggetarian": "eggetarian",
        "nonveg": "available",
    }[diet]
    city = profile["city"]
    spice = f"{args.min_spice}/5 or higher" if args.min_spice else f"{args.max_spice}/5 or lower"
    if args.min_spice and args.max_spice < 5:
        spice = f"{args.min_spice}–{args.max_spice} out of 5"
    return {
        "SEARCH": f"I couldn't find a matching listing in {city}.",
        "CLOSED": f"All matching restaurants in {city} are closed.",
        "DIET": f"None of the matching dishes at open restaurants in {city} are marked {label}.",
        "ALLERGEN": "Every matching dish that fits your diet at an open restaurant contains an allergen you avoid.",
        "SPICE": f"No {label} match in {city} meets your food preferences at spice level {spice}.",
        "LIMITS": "No available dish meets all your search limits.",
    }[result["blockedBy"]]


def browse(db, actor, args):
    profile = profile_for(db, actor.user)
    if (
        isinstance(args, s.Search)
        and args.city
        and args.city.strip().casefold() != profile["city"].casefold()
    ):
        raise models.Problem("CITY_MISMATCH", "Search is limited to the saved delivery city.")
    # Preserve the REST filter semantics, including exclusion aliases and inclusive ranges.
    fields = {"query": "q", "max_eta_minutes": "maxEta"}
    params = [
        (fields.get(k, to_camel(k)), str(v).lower() if isinstance(v, bool) else v)
        for k, v in args.model_dump(
            exclude_none=True, exclude={"restaurant_id", "city", "exclude_allergens"}
        ).items()
    ]
    params.extend(("exclude", a) for a in args.exclude_allergens)
    filters = catalogue.read_filters(QueryParams(params))
    result = catalogue.catalogue(db, profile, filters, getattr(args, "restaurant_id", None))
    if isinstance(args, s.Search) and not result["restaurants"]:
        result["explanation"] = explain_search(result, profile, args)
    return result


def view(db, actor, args):
    return cart.snapshot(db, cart.lock_cart(db, actor.user))["cart"]


def restrictions(args):
    return models.Constraints.model_validate(
        {
            k: v
            for k, v in {
                "diet": args.diet,
                "exclude": args.exclude_allergens,
                "maxTotal": args.max_total,
                "maxEta": args.max_eta_minutes,
            }.items()
            if v is not None
        }
    )


def add(db, actor, args):
    state = cart.lock_cart(db, actor.user)
    limits = restrictions(args)
    cmd = models.Add(
        action="add",
        version=state.version if args.version is None else args.version,
        dishId=args.dish_id,
        quantity=args.quantity,
        switchRestaurant=args.switch_restaurant,
        constraints=limits,
    )
    return cart.change_cart(db, actor, cmd, locked=state)


def edit(db, actor, args):
    fields = {"dishId": args.dish_id, "version": args.version}
    if isinstance(args, s.SetItem):
        cmd = models.SetQuantity(action="set", quantity=args.quantity, **fields)
    elif isinstance(args, s.SwapItem):
        cmd = models.Swap(action="swap", replacementId=args.replacement_id, **fields)
    else:
        cmd = models.Remove(action="remove", **fields)
    return cart.change_cart(
        db, actor, cmd, extra=restrictions(args) if isinstance(args, s.Restrictions) else None
    )


def preview(db, actor, args):
    result = checkout.preview_order(db, actor, args.version)
    data = result["cart"]
    steps = ["Show the exact preview and wait for explicit consent."]
    if actor.linked:
        steps.append(
            "Open the private link while signed in to the same Twiggy account and approve the exact order."
        )
    if data["overBudget"]:
        steps.append("Acknowledge the budget overage on the approval page.")
    if data["highValue"]:
        steps.append("Complete both approvals for the same total on the approval page.")
    return {**result, "approval_required": "approval_url" in result, "approval_steps": steps}


def place(db, actor, args):
    return checkout.place_order(db, actor, args.confirmation_id)


def track(db, actor, args):
    return orders.track_order(db, actor, UUID(args.order_id))


def cancel(db, actor, args):
    return orders.track_order(db, actor, UUID(args.order_id), cancel=True)


def history(db, actor, args):
    return {"orders": orders.recent_orders(db, actor)}


@dataclass(frozen=True)
class Tool:
    arguments: type[models.Input]
    result: type[s.Output]
    handler: Callable
    description: str
    read_only: bool = False
    destructive: bool = False
    idempotent: bool = False


TOOLS = {
    "search_restaurants": Tool(
        s.Search,
        s.Results,
        browse,
        "Find restaurants in the saved city. Each example dish meets all filters. Prices are INR, spice 0–5. Use max_total for a whole-order budget. Pass extra restrictions again when adding.",
        read_only=True,
    ),
    "get_menu": Tool(
        s.Menu,
        s.MenuResult,
        browse,
        "Get a restaurant's dishes by restaurant_id. Only recommend eligible dishes. Reasons explain exclusions. Listed allergens do not certify kitchen safety.",
        read_only=True,
    ),
    "add_to_cart": Tool(
        s.AddItem,
        s.Cart,
        add,
        "Add portions by dish_id. Pass any additional diet, exclude_allergens, max_total and max_eta_minutes for the whole cart. Check view_cart before retrying. Switching restaurants replaces the cart and requires consent and version.",
        destructive=True,
    ),
    "view_cart": Tool(
        s.Empty,
        s.Cart,
        view,
        "Get current cart version, items, total in INR, ETA in minutes and warnings.",
        read_only=True,
    ),
    "preview_order": Tool(
        s.Preview,
        s.PreviewResult,
        preview,
        "Review the current cart and issue a five-minute confirmation_id. Replaces prior preview. Show items, total, ETA, address and warnings. Ask for consent. If approval_required, give the user the private approval_url.",
        destructive=True,
    ),
    "place_order": Tool(
        models.Confirmation,
        s.Receipt,
        place,
        "Place a simulated order only after the user confirms the exact preview and completes any browser approvals. Requires its confirmation_id. Retry with the same ID for the existing receipt.",
        destructive=True,
        idempotent=True,
    ),
    "track_order": Tool(
        s.Order,
        s.Receipt,
        track,
        "Return the simulated order status, original delivery estimate and timestamped events.",
        read_only=True,
    ),
    "cancel_order": Tool(
        s.Order,
        s.Receipt,
        cancel,
        "Cancel a selected order with user consent while PLACED or ACCEPTED. Cancellation is final.",
        destructive=True,
        idempotent=True,
    ),
    "set_cart_quantity": Tool(
        s.SetItem,
        s.Cart,
        edit,
        "Set an existing line to an absolute quantity using the last seen cart version.",
        destructive=True,
    ),
    "remove_from_cart": Tool(
        s.RemoveItem,
        s.Cart,
        edit,
        "Remove one dish from the last seen version of the cart.",
        destructive=True,
    ),
    "swap_cart_item": Tool(
        s.SwapItem,
        s.Cart,
        edit,
        "Atomically replace a dish within the restaurant, preserving quantity. Failed swaps leave the cart unchanged.",
        destructive=True,
    ),
    "list_orders": Tool(
        s.Empty,
        s.History,
        history,
        "List up to 20 recent orders for the current account, newest first.",
        read_only=True,
    ),
}


def execute(tool, actor, args):
    # Validate the public projection before commit, including for irreversible writes.
    with pool.connection() as db:
        verify(db, actor)
        result = tool.handler(db, actor, args)
        if tool.result is s.Receipt:
            result["eta_minutes"] = result["cart"]["etaMinutes"]
        output = tool.result.model_validate(result).model_dump(mode="json")
    if tool.handler is cancel and output["status"] != "CANCELLED":
        # Due transitions must commit even if cancellation fails.
        raise models.Problem("TOO_LATE", "This order can no longer be cancelled.")
    return output
