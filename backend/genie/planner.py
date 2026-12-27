"""Bounded commerce plans. Every displayed item comes from a current MCP result."""

import secrets
from collections import Counter
from datetime import datetime
from zoneinfo import ZoneInfo

from ..catalogue import permits
from .client import previews
from .intent import constraints, restrict


def meal_slot(hour):
    if 5 <= hour < 11:
        return "Breakfast", ("idli", "upma", "dosa", "poha", "paratha", "vada")
    if 11 <= hour < 16:
        return "Lunch", ("thali", "rice", "biryani", "bowl", "pulao", "dal")
    if 16 <= hour < 19:
        return "Snack", ("chaat", "puri", "pav", "vada", "bhel", "tikka")
    if 19 <= hour < 23:
        return "Dinner", ("paneer", "biryani", "dal", "curry", "noodles", "khichdi")
    return "Late-night", ("soup", "khichdi", "dosa", "salad", "idli", "bowl")


def money(value):
    return f"₹{value:,.0f}" if value == int(value) else f"₹{value:,.2f}"


def new_ref():
    return secrets.token_urlsafe(18)


def option(restaurant, item):
    return {
        **item,
        "restaurant_id": restaurant["restaurant_id"],
        "restaurant_name": restaurant["name"],
        "restaurant_rating": restaurant["rating"],
        "cuisine": restaurant["cuisine"],
        "distance_km": restaurant["distance_km"],
    }


def menu_filters(filters):
    return {k: v for k, v in filters.items() if k not in {"restaurant", "cuisine", "min_rating"}}


def limits(cart):
    return {k: v for k, v in cart["constraints"].items() if v}


def merged(saved, cart):
    out = restrict(saved, limits(cart))
    for k in ("max_total", "max_eta_minutes"):
        if k in saved and k in limits(cart):
            out[k] = min(saved[k], out[k])
    return out


def conflict(cart, f):
    if cart["total"] > f.get("max_total", float("inf")):
        return "Your cart is over the requested limit."
    if cart["eta_minutes"] > f.get("max_eta_minutes", float("inf")):
        return "This order takes longer than requested."
    for line in cart["lines"]:
        if not permits(f.get("diet", "nonveg"), line) or set(line["allergens"]).intersection(
            f.get("exclude_allergens", [])
        ):
            return f"{line['name']} conflicts with your food restrictions."


def matches_line(lines, target):
    return [
        line for line in lines if all(w in line["name"].lower() for w in target.lower().split())
    ]


def describe(item):
    return f"{item['quantity']} × {item['name']} · {money(item['total'])} · {item['eta_minutes']} min · spice {item['spice_level']}/5"


class Plan:
    def __init__(self, tools, state, *, hinglish=False):
        self.hinglish = hinglish
        self.tools = tools
        self.call = tools.call
        self.s = state

    def offer(self, items, filters, cart, question, swap=None):
        self.s.update(choices=items[:3], filters=filters, version=cart["version"], swap=swap)
        return question

    async def budget_options(self, cart, f, selected=None):
        """An unaffordable addition can be an affordable swap. Never retry the write."""
        limit = f["max_total"]
        lines = cart["lines"]
        name = lines[0]["name"] if len(lines) == 1 else "Your cart"
        remaining = limit - cart["total"]
        if remaining < 0:
            why = f"{name} costs {money(cart['total'])}, above your {money(limit)} limit."
        else:
            why = f"You have {money(remaining)} left under your {money(limit)} limit."
        if len(lines) != 1:
            return why + " Which cart item should I change or remove?"
        old = lines[0]
        filters = menu_filters(f)
        # Quote the real quantity held by swap_cart_item, not a single-portion price.
        menu = await self.call(
            "get_menu",
            restaurant_id=cart["restaurant"]["restaurant_id"],
            quantity=old["quantity"],
            **filters,
        )
        options = [d for d in menu["items"] if d["eligible"] and d["dish_id"] != old["dish_id"]]
        if selected:
            options = [d for d in options if d["dish_id"] == selected["dish_id"]]
        else:
            # Prefer a more affordable variant of the dish already in the cart.
            original = old["name"].partition(" (")[0]
            options.sort(key=lambda d: d["name"].partition(" (")[0] != original)
        if options:
            item = option(menu["restaurant"], options[0])
            return self.offer(
                [item],
                filters,
                cart,
                f"{why} I can swap it for {describe(item)}. Tap the dish or say “go with this one” to review the swap.",
                swap=old["dish_id"],
            )
        if remaining >= 0:
            return why + " Keep the current cart for checkout or choose another dish?"
        if old["quantity"] > 1 and old["price"] <= limit:
            return why + " Would you like fewer portions? You can say “make it one”."
        if limits(cart).get("max_total", float("inf")) < cart["total"]:
            return why + " Please edit your cart limit or remove an item."
        return (
            why
            + f" Choose another dish or say “set budget to {money(cart['total'])}” to keep this one."
        )

    async def preview(self, cart):
        filters = self.s.get("filters", {})
        if cart["total"] > filters.get("max_total", float("inf")):
            return await self.budget_options(cart, filters)
        if reason := conflict(cart, filters):
            return reason + " Which item should I change?"
        self.s.update(version=cart["version"], choices=[], swap=None)
        if not cart["lines"]:
            return "Your cart is empty. What sounds good?"
        data = await self.call("preview_order", version=cart["version"])
        cart = data["cart"]
        self.s.update(
            approval=previews.encrypt(data["confirmation_id"].encode()).decode(),
            review={
                "ref": new_ref(),
                "stage": "approve",
                "cart": cart,
                "expires_at": data["expires_at"],
            },
        )
        if self.hinglish:
            return f"{cart['restaurant']['name']} se total {money(cart['total'])}, lagbhag {cart['eta_minutes']} min mein. Simulated order place karun?"
        return f"Your total is {money(cart['total'])} from {cart['restaurant']['name']}, about {cart['eta_minutes']} min. Place this simulated order?"

    async def search(self, f, qty, cart):
        # For large group orders, price a single portion and check the requested total
        # explicitly. The saved budget is soft, a stated limit is always hard.
        group = qty > 1 and "max_total" not in f
        data = await self.call("search_restaurants", **f, quantity=1 if group else qty, limit=25)
        venues = data["restaurants"]
        if cart["restaurant"] and "sort" not in f:
            venues.sort(key=lambda r: r["restaurant_id"] != cart["restaurant"]["restaurant_id"])
        items = [option(r, m) for r in venues for m in r["matches"] if m["eligible"]]
        if group:
            for item in items:
                item.update(quantity=qty, total=round(qty * item["price"], 2))
            items.sort(key=lambda x: x["total"] > cart["budget"])
        self.s["matches"] = data["total"]
        if items:
            # Cover different restaurants first, then fill the filmstrip with variants.
            leaders, variants = {}, []
            for item in items:
                rid = item["restaurant_id"]
                if rid in leaders:
                    variants.append(item)
                else:
                    leaders[rid] = item
            self.tools.scene(
                "browse",
                [*leaders.values(), *variants],
                sort=f.get("sort", "recommended"),
                count=data["total"],
            )
        return items, data

    async def personal(self, f, cart):
        """Use history for ranking only. Revalidate every suggestion against today's menu."""
        items, result = await self.search(f, 1, cart)
        if not items:
            return await self.discover(f, 1, cart, True, result)
        slot, words = meal_slot(datetime.now(ZoneInfo("Asia/Kolkata")).hour)
        venues = {d["restaurant_id"] for d in items}
        history = [
            o
            for o in (await self.call("list_orders"))["orders"]
            if o["status"] != "CANCELLED" and o["restaurant"]["restaurant_id"] in venues
        ]
        picks = []
        if history:
            counts = Counter(o["restaurant"]["restaurant_id"] for o in history)
            rid = counts.most_common(1)[0][0]
            recent = next(o for o in history if o["restaurant"]["restaurant_id"] == rid)
            previous = await self.call("track_order", order_id=recent["order_id"])
            ids = {d["dish_id"] for d in previous["cart"]["lines"]}
            menu = await self.call("get_menu", restaurant_id=rid, **menu_filters(f))
            eligible = [option(menu["restaurant"], d) for d in menu["items"] if d["eligible"]]
            if eligible:
                top = next((d for d in eligible if d["dish_id"] in ids), eligible[0])
                picks.append(
                    {
                        **top,
                        "badge": "Ordered before" if top["dish_id"] in ids else "Familiar place",
                    }
                )

        def timely(d):
            return any(w in d["name"].lower() for w in words)

        ranked = sorted(
            items, key=lambda d: (not timely(d), d["eta_minutes"], -d["rating"], d["total"])
        )
        for d in ranked:
            if any(p["name"].partition(" (")[0] == d["name"].partition(" (")[0] for p in picks):
                continue
            picks.append({**d, "badge": slot + " pick" if timely(d) else "Quick delivery"})
            if len(picks) == 3:
                break
        self.s.update(quantity=1, personal=slot)
        return self.offer(picks, f, cart, "Choose a dish to review your order.")

    async def deals(self, f, qty, cart):
        """Compare separate MCP rankings. A price is a menu price, never a coupon."""
        picks = []
        seen = set()
        for sort, label in (
            ("price", "Lowest price"),
            ("fastest", "Fastest delivery"),
            ("rating", "Top restaurant"),
        ):
            items, result = await self.search({**f, "sort": sort}, qty, cart)
            if not items:
                return await self.discover(f, qty, cart, True, result)

            def metric(item, mode=sort):
                return {
                    "price": item["total"],
                    "fastest": item["eta_minutes"],
                    "rating": -item["restaurant_rating"],
                }[mode]

            best = min(map(metric, items))
            # Prefer different dishes when there are ties for first place.
            fresh = [d for d in items if d["dish_id"] not in seen]
            if not fresh:
                break
            bases = {d["name"].split(" (")[0] for d in picks}
            item = min(
                fresh,
                key=lambda d: (
                    metric(d),
                    d["name"].split(" (")[0] in bases,
                    d["total"],
                    d["eta_minutes"],
                ),
            )
            seen.add(item["dish_id"])
            picks.append({**item, "badge": label if metric(item) == best else "Another option"})
        self.s.update(quantity=qty)
        return self.offer(picks, f, cart, "Choose a dish to review your order.")

    async def alternatives(self, f, qty, cart, why):
        """Offer a preference change for explicit selection. Keep every hard limit."""
        alt = {k: v for k, v in f.items() if k not in {"dish", "restaurant", "cuisine"}}
        if alt != f:
            items, _ = await self.search(alt, qty, cart)
            if items:
                # Prefer savoury choices to desserts when replacing a savoury dish.
                if f.get("dish") and "sort" not in f:
                    items.sort(key=lambda d: d["spice_level"] == 0)
                return self.offer(items, alt, cart, why + " Which of these would you like instead?")
        if f.get("min_spice", 0) > 1:
            for level in (1, 0):
                milder = {**alt, "min_spice": level}
                items, _ = await self.search(milder, qty, cart)
                if items:
                    items.sort(key=lambda d: -d["spice_level"])
                    best = items[0]
                    return self.offer(
                        items,
                        milder,
                        cart,
                        f"{why} {best['name']} fits at {money(best['total'])} in {best['eta_minutes']} min, with spice {best['spice_level']}/5. Which milder option would you like?",
                    )
        return None

    async def discover(self, f, qty, cart, suggest, failed_search=None):
        self.s.update(filters=f, quantity=qty, version=cart["version"])
        items, result = ([], failed_search) if failed_search else await self.search(f, qty, cart)
        if items:
            if suggest:
                return self.offer(
                    items,
                    f,
                    cart,
                    "Ye options aapki pasand se match karte hain. Kaunsa chahiye?"
                    if self.hinglish
                    else "These match your preferences. Which one would you like?",
                )
            return await self.choose(items[0], cart, f)
        why = result["explanation"]
        if "dish" in f:
            why = f"{f['dish'].capitalize()} isn’t available with those settings. " + why
        elif "restaurant" in f and result["blocked_by"] == "SEARCH":
            why = f"I couldn’t find {f['restaurant']} in {cart['city']}."
        elif "cuisine" in f and result["blocked_by"] == "SEARCH":
            why = f"I couldn’t find {f['cuisine']} in {cart['city']}."
        # Loosening cost or ETA cannot fix a missing menu, diet or spice conflict.
        if result["blocked_by"] != "LIMITS":
            options = await self.alternatives(f, qty, cart, why)
            if options:
                return options
            self.s["refine"] = True
            if "max_total" in f:
                return (
                    why
                    + f" I also found no alternatives within {money(f['max_total'])} under your current restrictions. What would you like to change?"
                )
            return why + " What other dish would you like me to check?"
        trade = []
        for key, sort in [("max_total", "price"), ("max_eta_minutes", "fastest")]:
            if key not in f:
                continue
            probe = {k: v for k, v in f.items() if k != key}
            near, _ = await self.search({**probe, "sort": sort}, qty, cart)
            if near:
                item = near[0]
                trade.append(f"{money(item['total'])} in {item['eta_minutes']} min")
        if trade:
            self.s["refine"] = True
            return why + " I found " + " or ".join(trade) + ". Which new limit should I use?"
        if options := await self.alternatives(f, qty, cart, why):
            return options
        if "max_total" in f and "max_eta_minutes" in f:
            near, _ = await self.search(
                {k: v for k, v in f.items() if k not in {"max_total", "max_eta_minutes"}}
                | {"sort": "price"},
                qty,
                cart,
            )
            if near:
                self.s["refine"] = True
                return (
                    why
                    + f" One option costs {money(near[0]['total'])} and takes {near[0]['eta_minutes']} min. What limits would you like to try?"
                )
        self.s["refine"] = True
        return why + " What would you like to change?"

    async def choose(self, item, cart, f, swap=None, switch=False):
        rid = item["restaurant_id"]
        if cart["restaurant"] and cart["restaurant"]["restaurant_id"] != rid and not switch:
            self.s.update(
                pending={"kind": "switch", "ref": new_ref(), "item": item},
                version=cart["version"],
                filters=f,
            )
            return f"{describe(item)} is from {item['restaurant_name']}. Replace your current cart from {cart['restaurant']['name']}?"
        if (
            not swap
            and not switch
            and cart["lines"]
            and cart["total"] + item["total"] > f.get("max_total", float("inf"))
        ):
            return await self.budget_options(cart, f, item)
        menu = await self.call("get_menu", restaurant_id=rid, **menu_filters(f))
        live = next(
            (d for d in menu["items"] if d["dish_id"] == item["dish_id"] and d["eligible"]), None
        )
        if not live or live["price"] != item["price"] or live["spice_level"] != item["spice_level"]:
            return "That choice has changed or is unavailable. What should I look for instead?"
        self.tools.scene("menu", [item], venue=menu["restaurant"]["name"])
        if swap:
            updated = await self.call(
                "swap_cart_item",
                dish_id=swap,
                replacement_id=item["dish_id"],
                version=cart["version"],
                **constraints(f),
            )
        else:
            updated = await self.call(
                "add_to_cart",
                dish_id=item["dish_id"],
                quantity=item["quantity"],
                switch_restaurant=switch,
                version=cart["version"],
                **constraints(f),
            )
        self.s.update(last=item["dish_id"], filters=constraints(f))
        return describe(item) + ". " + await self.preview(updated)

    async def edit(self, intent, cart, f):
        lines = matches_line(
            cart["lines"],
            intent.target or intent.filters.get("dish", "")
            if intent.action == "quantity"
            else intent.target,
        )
        if not lines:
            return "I can’t find that item in your cart. What would you like to add?"
        if len(lines) > 1:
            self.s["edit"] = {
                "action": intent.action,
                "quantity": intent.quantity,
                "filters": intent.filters,
            }
            return "Which cart item do you mean? " + ", ".join(d["name"] for d in lines)
        line = lines[0]
        key = {"dish_id": line["dish_id"], "version": cart["version"]}
        if intent.action == "quantity":
            if not intent.quantity:
                return f"How many portions of {line['name']} would you like?"
            updated = await self.call(
                "set_cart_quantity", **key, quantity=intent.quantity, **constraints(f)
            )
        elif intent.action == "remove":
            updated = await self.call("remove_from_cart", **key)
        else:
            if "max_spice" in intent.filters:
                if not line["spice_level"]:
                    return (
                        "That dish is already at spice level 0. Would you like another mild dish?"
                    )
                f["max_spice"] = min(f["max_spice"], line["spice_level"] - 1)
            menu = await self.call(
                "get_menu", restaurant_id=cart["restaurant"]["restaurant_id"], **menu_filters(f)
            )
            options = []
            for d in menu["items"]:
                if not d["eligible"] or d["dish_id"] == line["dish_id"]:
                    continue
                price = d["price"] * line["quantity"]
                if cart["total"] - line["total"] + price > f.get("max_total", float("inf")):
                    continue
                options.append(
                    option(menu["restaurant"], dict(d, quantity=line["quantity"], total=price))
                )
            if not options:
                return "I couldn’t find a matching replacement here. Would you like to try another dish?"
            self.tools.scene("menu", options, venue=menu["restaurant"]["name"])
            return self.offer(
                options,
                f,
                cart,
                f"Which of these should replace {line['name']} (spice {line['spice_level']}/5)?",
                line["dish_id"],
            )
        self.s.update(filters=constraints(f))
        if not updated["lines"]:
            self.s.pop("filters", None)
        return await self.preview(updated)

    async def history(self, action, cart=None, f=None):
        orders = (await self.call("list_orders"))["orders"]
        last = next((o for o in orders if action != "usual" or o["status"] != "CANCELLED"), None)
        if not last:
            return "I couldn’t find a previous order for that. What would you like to eat?"
        receipt = await self.call("track_order", order_id=last["order_id"])
        name = last["restaurant"]["name"]
        if action == "track":
            return f"Your order from {name} is {receipt['status'].lower().replace('_', ' ')}. Original estimate was {receipt['eta_minutes']} min."
        if action == "cancel":
            if not receipt["can_cancel"]:
                return f"The order from {name} can no longer be cancelled."
            self.s["pending"] = {"kind": "cancel", "ref": new_ref(), "order_id": last["order_id"]}
            return f"Cancel the {money(last['total'])} order from {name} (#{last['order_id'][:8]})?"
        if cart["lines"]:
            return "There are already items in the cart. Would you like to review them before reordering?"
        old = receipt["cart"]
        if len(old["lines"]) > 3:
            return "That order is too large to repeat in one turn. Which dish should we start with?"
        f = merged(f, old)
        menu = await self.call(
            "get_menu", restaurant_id=last["restaurant"]["restaurant_id"], **menu_filters(f)
        )
        eligible = {d["dish_id"]: d for d in menu["items"] if d["eligible"]}
        if not all(d["dish_id"] in eligible for d in old["lines"]):
            return "Your usual no longer matches availability or your preferences. Would you like other suggestions?"
        if sum(eligible[d["dish_id"]]["price"] * d["quantity"] for d in old["lines"]) > f.get(
            "max_total", float("inf")
        ):
            return "Your usual now exceeds your limit. Which dish would you like instead?"
        for d in old["lines"]:
            cart = await self.call(
                "add_to_cart",
                dish_id=d["dish_id"],
                quantity=d["quantity"],
                version=cart["version"],
                **constraints(f),
            )
        return "I repriced your last order. " + await self.preview(cart)

    async def run(self, intent, pending=None):
        s = self.s
        choices = s.pop("choices", [])
        swap = s.pop("swap", None)
        edit = s.pop("edit", None)
        refine = s.pop("refine", False)
        if intent.action in ("track", "cancel"):
            return await self.history(intent.action)
        cart = await self.call("view_cart")
        if intent.action == "preview":
            return await self.preview(cart)
        if (
            pending
            or intent.action in ("select", "swap", "remove", "quantity", "reference", "pick")
            or edit
        ) and s.get("version", cart["version"]) != cart["version"]:
            return "Your cart changed. Would you like to review it first?"
        saved = s.get("filters", {})
        f = merged(saved, cart)
        if pending:
            return await self.choose(pending["item"], cart, f, switch=True)
        if intent.action == "pick" and choices:
            intent.action = "select"
            intent.index = 0
        if intent.action == "reference":
            if len(choices) > 1:
                return self.offer(
                    choices,
                    f,
                    cart,
                    "Which option do you mean? Tap a dish or say “first”, “second” or “third”.",
                    swap,
                )
            if not choices:
                if not cart["lines"]:
                    return "Your cart is empty. Which dish should I look up?"
                if cart["total"] > f.get("max_total", float("inf")) and "max_total" not in limits(
                    cart
                ):
                    total = money(cart["total"])
                    return (
                        f"Your cart is {total}, above your {money(f['max_total'])} limit. "
                        f"To review this cart, say “set budget to {total}”. For a cheaper swap, tell me a dish or spice level."
                    )
                return await self.preview(cart)
            intent.index = 0
            intent.action = "select"
        if intent.action == "no_extras":
            if choices and s.get("version") == cart["version"]:
                return self.offer(choices, f, cart, "Tap a dish to continue.", swap)
            if cart["lines"]:
                return await self.preview(cart)
            return await self.discover(f, 1, cart, True)
        if intent.action == "select":
            if intent.index >= len(choices):
                return "Which dish would you like? I don’t have that numbered choice."
            return await self.choose(
                choices[intent.index], cart, restrict(f, constraints(intent.filters)), swap
            )
        if edit and "dish" in intent.filters:
            intent.action = edit["action"]
            intent.quantity = edit["quantity"]
            intent.target = intent.filters["dish"]
            intent.filters = edit["filters"]
        # A fresh food request replaces soft filters left by a previous miss.
        # Diet, allergens, budget and deadline stay active across dishes.
        if intent.action in {"order", "suggest", "taste", "deals"} and any(
            key in intent.filters
            for key in ("dish", "restaurant", "cuisine", "min_spice", "max_spice")
        ):
            refine = False
        if intent.action in {"deals", "personal"}:
            refine = False
        if intent.action == "restrict" and choices and not swap:
            refine = True
        if not refine:
            f = constraints(f)
        if "min_spice" in intent.filters:
            f.pop("max_spice", None)
        if "max_spice" in intent.filters:
            f.pop("min_spice", None)
        f = restrict(f, intent.filters)
        for key in ("max_total", "max_eta_minutes"):
            if key in limits(cart) and f[key] > limits(cart)[key]:
                return "Your cart has a stricter limit. Please change it in the cart before increasing it here."
        s.update(filters=f, version=cart["version"])
        if intent.action == "personal":
            return await self.personal(f, cart)
        if intent.action == "deals":
            return await self.deals(f, intent.quantity or 1, cart)
        if intent.action == "taste":
            if cart["lines"] and "cuisine" not in f:
                if cart["total"] > f.get("max_total", float("inf")):
                    return await self.budget_options(cart, f)
                if all(
                    f.get("min_spice", 0) <= line["spice_level"] <= f.get("max_spice", 5)
                    for line in cart["lines"]
                ):
                    return "Your cart already matches that spice level. " + await self.preview(cart)
                if len(cart["lines"]) == 1:
                    intent.action = "swap"
                    return await self.edit(intent, cart, f)
            return await self.discover(f, 1, cart, True)
        if intent.action == "restrict" and cart["lines"] and not refine:
            return await self.preview(cart)
        if intent.action == "usual":
            return await self.history("usual", cart, f)
        if intent.action in ("quantity", "remove", "swap"):
            return await self.edit(intent, cart, f)
        qty = intent.quantity or (s.get("quantity", 1) if refine else 1)
        return await self.discover(f, qty, cart, intent.action in ("suggest", "restrict") or refine)
