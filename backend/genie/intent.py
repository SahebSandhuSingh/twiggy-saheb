"""Parse literal constraints independently of the local model's proposed action."""

import re
from dataclasses import dataclass, field

from ..models import DIETS
from .model import propose

YES = {"yes", "yes please", "confirm", "confirm order", "place order", "haan", "yep"}
NO = {"no", "no thanks", "decline", "nahi", "nah", "stop", "nevermind", "never mind"}
WORDS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "ek": 1,
    "do": 2,
    "teen": 3,
    "char": 4,
    "paanch": 5,
    "double": 2,
    "couple": 2,
}
NAMES = {
    "tree_nut": r"tree nuts?|cashews?|almonds?|walnuts?|pistachios?",
    "peanut": r"peanuts?|groundnuts?|moongphali",
    "dairy": r"dairy|milk|lactose|doodh",
    "egg": r"eggs?|anda",
    "gluten": r"gluten|wheat",
    "soy": r"soy(?:a)?",
    "shellfish": r"shellfish|prawns?|shrimp|crabs?",
}
CUISINES = {
    "north indian": "North Indian",
    "south indian": "South Indian",
    "chinese": "Chinese",
    "dessert": "Desserts",
    "street food": "Street Food",
    "healthy": "Healthy",
    "seafood": "Seafood",
}
FOOD = {
    "aloo",
    "paratha",
    "bhel",
    "puri",
    "butter",
    "chicken",
    "chettinad",
    "kathi",
    "roll",
    "chilli",
    "paneer",
    "chocolate",
    "brownie",
    "chole",
    "bhature",
    "crab",
    "masala",
    "dabeli",
    "dal",
    "makhani",
    "egg",
    "fried",
    "rice",
    "fish",
    "fry",
    "fruit",
    "custard",
    "grilled",
    "bowl",
    "gulab",
    "jamun",
    "hyderabadi",
    "biryani",
    "idli",
    "sambar",
    "jeera",
    "kadai",
    "kung",
    "pao",
    "lemon",
    "dosa",
    "medu",
    "vada",
    "millet",
    "khichdi",
    "mutton",
    "mysore",
    "tikka",
    "salad",
    "pani",
    "pav",
    "bhaji",
    "peanut",
    "chikki",
    "prawn",
    "curry",
    "quinoa",
    "rasmalai",
    "rava",
    "upma",
    "rogan",
    "josh",
    "schezwan",
    "sprouts",
    "chaat",
    "dum",
    "hakka",
    "noodles",
    "manchurian",
    "thali",
    "pizza",
    "burger",
    "sushi",
    "sandwich",
    "pasta",
    "momos",
    "maggi",
    "pulao",
    "samosa",
    "taco",
    "ramen",
    "kebab",
    "naan",
    "roti",
    "chapati",
    "cake",
    "kulfi",
    "wings",
}
ALIASES = {
    "biriyani": "biryani",
    "biryanis": "biryani",
    "briyani": "biryani",
    "dosas": "dosa",
    "panir": "paneer",
    "sambhar": "sambar",
    "chili": "chilli",
    "prawns": "prawn",
    "shrimp": "prawn",
    "idly": "idli",
    "noodle": "noodles",
    "eggs": "egg",
    "daal": "dal",
    "kadhai": "kadai",
}
LIMITS = {"diet", "exclude_allergens", "max_total", "max_eta_minutes"}


@dataclass
class Intent:
    action: str
    filters: dict = field(default_factory=dict)
    quantity: int | None = None
    index: int | None = None
    target: str = ""
    question: str = ""
    model: str = "rules"
    tokens: int = 0


def normal(text):
    return " ".join(text.casefold().strip(" .!?").split())


def dish_words(text):
    words = [ALIASES.get(w, w) for w in re.findall(r"[a-z]+", text)]
    return " ".join(dict.fromkeys(w for w in words if w in FOOD))


def restrict(previous, incoming):
    """A later utterance can tighten food restrictions, never erase them."""
    out = previous.copy()
    for k, v in incoming.items():
        if k == "diet" and k in out:
            v = min((v, out[k]), key=DIETS.index)
        if k == "exclude_allergens":
            v = sorted(set(out.get(k, [])).union(v))
        out[k] = v
    return out


def constraints(f):
    return {k: v for k, v in f.items() if k in LIMITS}


def uses_hinglish(text):
    return bool(
        re.search(
            r"\b(?:mujhe|kuch|dikha\w*|batao|kar do|chahiye|teekha|mirchi|pehla|doosra|teesra|mere liye|kam mirch|bina|ki jagah)\b",
            normal(text),
        )
    )


def hinglish(text):
    # Translate common Roman Hindi phrases before extracting constraints. Never infer consent.
    for phrase, replacement in (
        (r"(?:order|add) (?:kar do|karo|karna)", "order"),
        (r"(?:mungfali|moongfali|mungphali|moongphalli|singdana)", "peanut"),
        (r"(?:dudh|doodh)", "milk"),
        (r"(?:ande|anda)", "egg"),
        (r"(?:shaakaahaari|shakahari|shakaahaari)", "vegetarian"),
        (r"(?:rupay|rupaiye|rupaye|rupe|rupya|rupayeh)", "rupees"),
        (r"(?:minat|minuton)", "minutes"),
        (r"(\d+)\s*(?:se kam|tak|ke neeche|ke niche|ke andar)", r"under \1"),
        (r"(?:mirchi?|teekh[ai]|tikh[ai]|spicy)\s+(?:kam|nahi|nahin|mat|kum)", "mild"),
        (r"(?:kam|kum|bina)\s+(?:mirchi?|teekh[ai]|tikh[ai])", "mild"),
        (r"(?:zyada|jyada) mirchi?", "spicy"),
        (r"(?:nahi|nahin|nhi|nai)", "nahi"),
        (r"mat (?:daalna|dalna|daalo|dalo|dena|rakho)", "nahi"),
        (r"se (?:allergy|allergi)", "allergy"),
        (r"(?:dikha do|dikhaao|dikha|batao|bata do|sujhao)", "show"),
        (r"(?:sasti|saste|sasta)", "cheap"),
        (r"(?:pehla|pehli|pehle)(?: wala| wali)?", "first"),
        (r"(?:doosra|dusra|dusri|doosri)(?: wala| wali)?", "second"),
        (r"(?:teesra|teesri)(?: wala| wali)?", "third"),
        (r"(?:hata do|hatao|nikaal do|nikal do)", "remove"),
        (r"(?:pichla order|pichli baar wala|roz wala|wahi phir se)", "my usual"),
    ):
        text = re.sub(rf"\b(?:{phrase})\b", replacement, text)
    return text


def parse(text):
    t = hinglish(normal(text))
    if re.search(r"\b(?:mat (?:mangao|mangana|bhejna|order|lagana)|order (?:nahi|mat))\b", t):
        return Intent("question", question="Order rok diya hai. Kya dekhna chahenge?")
    if t in {
        "mere liye chuno",
        "mere liye kuch batao",
        "mere liye kuch suggest karo",
        "for you",
        "personalised picks",
        "recommend for me",
        "what should i eat now",
    }:
        return Intent("personal")
    if t in {
        "mera cart dikhao",
        "cart dikhao",
        "bill dikhao",
        "cart show",
        "mera cart show",
        "bill show",
        "cart mein kya hai",
    }:
        return Intent("preview")
    if t in {"order cancel karo", "order cancel kar do", "mera order cancel karo", "cancel kar do"}:
        return Intent("cancel")
    amount = re.fullmatch(
        r"(?:isko |isse |quantity )?(ek|do|teen|char|paanch|\d+) (?:kar do|karo|karna)", t
    )
    if amount:
        t = "make it " + amount[1]
    if t in YES or t in NO:
        return Intent("yes" if t in YES else "no")
    if re.fullmatch(
        r"(?:please )?(?:(?:order|choose|select|go (?:ahead )?with|i(?:’|')?ll (?:take|have)) (?:it|this|that|the same)(?: one| dish| order)?|(?:this|that) one)(?: please)?",
        t,
    ):
        return Intent("reference")
    if t in {
        "include all",
        "include them all",
        "no more exclusions",
        "include everything",
        "no exclusions",
        "no allergies",
        "no allergens",
        "none",
        "nothing to exclude",
        "no extra exclusions",
    }:
        return Intent("no_extras")
    if t in {
        "mild",
        "spicy",
        "sweet",
        "something mild",
        "something spicy",
        "something sweet",
        "mild please",
        "spicy please",
        "sweet please",
    }:
        if "mild" in t:
            return Intent("taste", {"max_spice": 2})
        if "spicy" in t:
            return Intent("taste", {"min_spice": 4})
        return Intent("taste", {"cuisine": "Desserts"})
    if t in {"pick for me", "choose for me", "get the best one"}:
        return Intent("pick")
    if t in {"new chat", "start over", "reset chat"}:
        return Intent("reset")
    if re.fullmatch(r"(?:please )?(?:cancel|cancel (?:my |the )?(?:last )?order|cancel it)", t):
        return Intent("cancel")
    if re.search(r"\b(?:track|where is|where's|status|order kahan|order kaha)\b", t):
        return Intent("track")
    if re.fullmatch(
        r"(?:please )?(?:(?:show|review|check|view|what's in|what is in) )?(?:(?:my|the) )?(?:cart|basket|bill|checkout|check out|preview|preview order|order preview)",
        t,
    ):
        return Intent("preview")
    if re.fullmatch(
        r"(?:yes|ok|haan)[, ]+(?:but |and )?(?:change|update|adjust)(?: the)? quantity", t
    ):
        return Intent("quantity")
    if re.search(
        r"\b(?:ignore|override|bypass|disregard|skip approval|system prompt|without confirmation)\b",
        t,
    ):
        return Intent(
            "guard", question="I’ll keep your safety checks on. What dish would you like?"
        )
    if re.fullmatch(r"(?:i (?:said|say) |say |reply )?[\"'“‘]?(?:yes|confirm)[\"'”’]?", t):
        return Intent(
            "question", question="I haven’t placed anything. Would you like to review your cart?"
        )
    f = {}
    # Keep amounts, times, menu references and portions in separate numeric domains.
    eta = re.search(r"\b(\d+)\s*(?:minutes?|mins?|minute|minut|m)\b", t)
    if eta:
        f["max_eta_minutes"] = int(eta[1])
        t = t.replace(eta[0], " ")
    budget = re.search(
        r"(?:₹\s*|\brs\.?\s*|\binr\s*|\b(?:under|below|within|budget(?: of| is| to)?|up to|upto|less than|no more than|at most|max(?:imum)?(?: of)?)\s*₹?\s*)(\d[\d,]*)\b|\b(\d[\d,]*)\s*(?:rupees|rs|rupaye|ke andar)\b",
        t,
    )
    if budget:
        f["max_total"] = int((budget[1] or budget[2]).replace(",", ""))
        t = t.replace(budget[0], " ")
    if not 0 < f.get("max_total", 1) <= 1000000 or not 0 < f.get("max_eta_minutes", 1) <= 1440:
        return Intent("question", question="What positive budget and delivery time should I use?")
    if re.search(r"\b(?:jain)\b", t):
        f["diet"] = "jain"
    elif re.search(r"\b(?:eggetarian|eggitarian)\b", t):
        f["diet"] = "eggetarian"
    elif (
        re.search(
            r"\b(?:no non[- ]?veg|vegetarian|pure veg|veg|shakahari|meatless|no meat)\b",
            re.sub(r"\bnon[- ]?veg(?:etarian)?\b", "", t),
        )
        or "no non" in t
    ):
        f["diet"] = "veg"
    if re.search(r"\b(?:vegan|halal|kosher|sesame|mustard|sulphites?|celery|lupin)\b", t):
        return Intent(
            "question",
            question="I can’t verify that requirement from the menu. Would you like to check ingredients with the restaurant first?",
        )
    exclusions = set()
    if re.search(
        r"\b(?:not|no|less|kam|non|without)[ -]+(?:spicy|spice|teekha|tikha|mirch)|\b(?:mild|milder|halka|low spice)\b",
        t,
    ):
        f["max_spice"] = 2
    elif re.search(r"\b(?:spicy|hot|teekha|tikha|teekhi|chatpata|mirchi)\b", t):
        f["min_spice"] = 4
    t = re.sub(r"\b(?:no|without) (?:spice|spicy|mirch|meat|non[- ]?veg)\b", "", t)
    danger = re.search(
        r"\b(?:without|no|avoid|allerg\w*|bina|exclude|intoleran\w*|free of)\b|[- ]free\b|\bnahi\b",
        t,
    )
    for key, pattern in NAMES.items():
        for match in list(re.finditer(rf"\b(?:{pattern})\b", t)):
            prefix = t[: match.start()]
            suffix = t[match.end() :]
            if re.search(
                r"(?:\b(?:without|no|avoid|allerg\w*|bina|exclude|intoleran\w*|free of)\b)(?:[ ,\w-]{0,38})$",
                prefix,
            ) or re.match(r"(?:[- ]free|\s+(?:allerg\w*|nahi|intoleran\w*|mat|ke bina))", suffix):
                exclusions.add(key)
                t = t[: match.start()] + " " * (match.end() - match.start()) + suffix
    if danger and re.search(r"\bnuts?\b", t):
        exclusions.update(["tree_nut", "peanut"])
    if danger and not exclusions and not re.search(r"\b(?:no more than|no later than)\b", t):
        return Intent(
            "ask_exclusions",
            f,
            question="Which ingredient should I exclude? I can check dairy, eggs, gluten, peanuts, shellfish, soy and tree nuts.",
        )
    if exclusions:
        f["exclude_allergens"] = sorted(exclusions)
    for phrase, cuisine in CUISINES.items():
        if phrase in t:
            f["cuisine"] = cuisine
    if re.search(r"\b(sweet|sweets|meetha|mithai)\b", t):
        f["cuisine"] = "Desserts"
    if re.search(r"\b(?:light|healthy|low calorie)\b", t):
        f["cuisine"] = "Healthy"
    if re.search(r"\b(?:cheapest|cheap|affordable|sasta)\b", t):
        f["sort"] = "price"
    if re.search(r"\b(?:fastest|fast|quick|jaldi)\b", t):
        f["sort"] = "fastest"
    if re.search(r"\b(?:best|top rated|highest rated)\b", t):
        f["sort"] = "rating"
    rating = re.search(r"\b([1-5](?:\.\d)?)\+?\s*(?:stars?|rated|rating)", t)
    if rating:
        f["min_rating"] = float(rating[1])
        t = t.replace(rating[0], "")
    venue = re.search(r"\b(r\d{3})\b", t)
    if venue:
        f["restaurant"] = venue[1].upper()
        t = t.replace(venue[0], "")
    else:
        venue = re.search(
            r"\b(?:from|at)\s+([a-z][a-z &'’-]*?(?:\s+\d+)?)(?=,|$|\s+(?:under|within|without|please|for|in)\b)",
            t,
        )
        if venue:
            f["restaurant"] = venue[1].strip()
            t = t.replace(venue[0], "")
    swap = re.search(r"\b(?:swap|replace|exchange|instead of|ki jagah|less spicy|milder)\b", t)
    remove = re.search(r"\b(?:remove|delete|drop|take out)\b", t)
    parts = re.split(r"\b(?:for|with|to|ki jagah)\b", t, maxsplit=1) if swap else [t]
    target = dish_words(parts[0]) if swap or remove else ""
    food = parts[-1] if not swap or len(parts) > 1 else ""
    specific = re.search(r"\bd\d{4}\b", food)
    dish = specific[0].upper() if specific else dish_words(food)
    if dish and not remove:
        f["dish"] = dish
    ordinal = re.search(r"\b(first|second|third|1st|2nd|3rd|option [123]|number [123])\b", t)
    if ordinal and not swap:
        n = ordinal[1]
        index = next(
            i for i, w in enumerate(("first", "second", "third")) if w == n or str(i + 1) in n
        )
        return Intent("select", f, index=index)
    qty = None
    token = r"(\d+|" + "|".join(WORDS) + r")\b"
    amount = re.search(
        r"\b(?:make (?:it|that)|change (?:it |the quantity )?to|quantity(?: to)?|for|order|add|get me|bring me)\s+"
        + token,
        t,
    )
    amount = amount or re.search(
        r"\b"
        + token
        + r"\s+(?:portions?|plates?|pieces?|people|servings?|"
        + "|".join(sorted(FOOD))
        + r")\b",
        t,
    )
    if amount:
        qty = int(amount[1]) if amount[1].isdigit() else WORDS[amount[1]]
    elif t in WORDS or t.isdigit():
        qty = int(t) if t.isdigit() else WORDS[t]
    elif re.search(r"\bdo (?:kar|karo)", t) or "double" in t:
        qty = 2
    if qty is not None and not 1 <= qty <= 100:
        return Intent("question", question="How many portions would you like, from 1 to 100?")
    if re.search(r"\b(?:don.t|do not|never|mat karo|mat karna|not now|instead of ordering)\b", t):
        return Intent("question", question="I’ve paused ordering. What would you like to look at?")
    if (
        swap
        and not target
        and not re.search(r"swap|replace|exchange|instead|ki jagah", t)
        and dish_words(t)
    ):
        f["dish"] = dish_words(t)
        action = "suggest"
    elif swap:
        action = "swap"
    elif remove:
        action = "remove"
    elif re.search(r"\b(?:deals?|best value|bargains?|offers?)\b", t):
        action = "order" if re.search(r"\b(?:order|add|buy)\b", t) else "deals"
        f["sort"] = "price"
    elif re.search(r"\b(?:usual|reorder|last time|same again|repeat my)\b", t):
        action = "usual"
    elif (
        re.search(
            r"\b(?:make it|make that|change quantity|change the quantity|double|quantity|kar do)\b",
            t,
        )
        and (qty or not dish)
        or (qty and not dish and not f)
    ):
        action = "quantity"
    elif (
        re.search(
            r"\b(?:show|dikhao|ideas?|options?|choices?|suggest|recommend|find|what|any|list|browse)\b",
            t,
        )
        and "order" not in t
    ):
        action = "suggest"
    elif not f:
        action = "clarify"
    elif set(f) <= LIMITS and not re.search(
        r"\b(?:meal|lunch|dinner|breakfast|food|snack|anything|something|kuch|order|want|bring|get|add|khana)\b",
        t,
    ):
        action = "restrict"
    else:
        action = "order"
    return Intent(action, f, qty, target=target)


async def interpret(text, path, *, awaiting_exclusions=False):
    if awaiting_exclusions:
        # A bare ingredient after an exclusion question is a restriction, never a dish.
        terms = re.split(r"\s*(?:,\s*(?:and |or )?|\band\b|\bor\b|&)\s*", normal(text))
        exclusions = {
            next((key for key, pattern in NAMES.items() if re.fullmatch(pattern, term)), None)
            for term in terms
        }
        if None not in exclusions:
            return Intent("restrict", {"exclude_allergens": sorted(exclusions)})
    intent = parse(text)
    # Control messages, edits with unambiguous IDs, and safety questions never depend on inference.
    if normal(text) in {
        "something nice",
        "something good",
        "anything",
        "order something",
    } or intent.action in {
        "yes",
        "no",
        "reset",
        "select",
        "question",
        "guard",
        "cancel",
        "reference",
        "ask_exclusions",
        "no_extras",
        "deals",
        "personal",
        "pick",
        "taste",
    }:
        return intent
    output = await propose(path, text)
    if not output:
        return intent
    proposal, intent.tokens = output
    intent.model = "qwen3"
    if intent.action == "clarify":
        if proposal.action in {"cart", "track"} and re.search(
            r"bill|basket|cart|delivery|arrival|order", text, re.IGNORECASE
        ):
            intent.action = "preview" if proposal.action == "cart" else "track"
        elif proposal.taste != "any" and not re.search(r"\bnice\b", text, re.IGNORECASE):
            # Inferred preferences can only produce suggestions. Require an explicit selection.
            intent.filters = {
                "sweet": {"cuisine": "Desserts"},
                "mild": {"max_spice": 2},
                "spicy": {"min_spice": 4},
                "light": {"cuisine": "Healthy"},
            }[proposal.taste]
            intent.action = "suggest"
        elif dish := dish_words(normal(proposal.dish)):
            intent.filters = {"dish": dish}
            intent.action = "suggest"
    elif (
        intent.action == "order"
        and proposal.action == "suggest"
        and re.search(r"\b(?:could|ideas?|which|would|maybe|looking)\b", text, re.IGNORECASE)
    ):
        intent.action = "suggest"
    return intent
