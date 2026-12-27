import re
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

CENTERS = {
    "Bengaluru": (12.9716, 77.5946),
    "Mumbai": (19.076, 72.8777),
    "Delhi": (28.6139, 77.209),
    "Hyderabad": (17.385, 78.4867),
    "Chennai": (13.0827, 80.2707),
    "Pune": (18.5204, 73.8567),
}
DIETS = ("jain", "veg", "eggetarian", "nonveg")
Diet = Literal["jain", "veg", "eggetarian", "nonveg"]
Money = Annotated[int, Field(ge=1, le=1_000_000)]
Quantity = Annotated[int, Field(ge=1, le=100)]
DishID = Annotated[str, Field(pattern=r"^D[0-9]{4}$")]
Secret = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{43}$")]
ALIASES = {
    "milk": "dairy",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "tree_nuts": "tree_nut",
    "eggs": "egg",
    "soya": "soy",
}
ALLERGENS = {"dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"}


class Problem(Exception):
    def __init__(self, code, message, status=409, cart=None, *, audit_code=None):
        super().__init__(message)
        self.status = status
        self.audit_code = audit_code or code
        self.body = {"code": code, "error": message}
        if cart is not None:
            self.body["cart"] = cart


def allergens(values):
    result = []
    if len(values) > 30:
        raise ValueError("Too many exclusions")
    for raw in values:
        value = re.sub("[- ]+", "_", raw.strip().lower())
        key = ALIASES.get(value, value)
        if key not in ALLERGENS:
            raise ValueError("Unknown allergen")
        if key not in result:
            result.append(key)
    return result


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)

    @model_validator(mode="before")
    @classmethod
    def reject_nulls(cls, data):
        if isinstance(data, dict) and any(
            value is None and not (key == "maxTotal" and data.get("action") == "limit")
            for key, value in data.items()
        ):
            raise ValueError("Unexpected null")
        return data


class Login(Input):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class Register(Login):
    name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=10, max_length=128)

    @field_validator("name")
    @classmethod
    def valid_name(cls, value):
        if not value.strip():
            raise ValueError("Missing name")
        return value.strip()


class Evaluation(Input):
    city: str
    diet: Diet
    allergens: list[str]
    budget: Money = 500

    @field_validator("city")
    @classmethod
    def supported(cls, value):
        if value not in CENTERS:
            raise ValueError("Unknown city")
        return value

    @field_validator("allergens")
    @classmethod
    def normalize(cls, values):
        return allergens(values)


class Point(Input):
    latitude: float
    longitude: float


class Profile(Evaluation):
    budget: Money
    address: str = Field(min_length=3, max_length=240)
    point: Point | None = None

    @model_validator(mode="after")
    def location(self):
        self.address = self.address.strip()
        if len(self.address) < 3:
            raise ValueError("Address too short")
        lat, lon = CENTERS[self.city]
        if self.point and (
            abs(self.point.latitude - lat) > 0.45 or abs(self.point.longitude - lon) > 0.45
        ):
            raise ValueError("Outside service area")
        return self


class Constraints(Input):
    diet: Diet | None = None
    exclude: list[str] = Field(default_factory=list)
    maxTotal: Money | None = None
    maxEta: int | None = Field(default=None, ge=1, le=1440)

    @field_validator("exclude")
    @classmethod
    def normalize(cls, values):
        return allergens(values)


class Version(Input):
    version: int = Field(ge=0)


class Line(Version):
    dishId: DishID


class Add(Line):
    action: Literal["add"]
    quantity: Quantity = 1
    switchRestaurant: bool = False
    constraints: Constraints = Field(default_factory=Constraints)


class SetQuantity(Line):
    action: Literal["set"]
    quantity: Quantity


class Swap(Line):
    action: Literal["swap"]
    replacementId: DishID


class Remove(Line):
    action: Literal["remove"]


class Clear(Version):
    action: Literal["clear"]


class Limit(Version):
    action: Literal["limit"]
    maxTotal: Money | None


class Confirmation(Input):
    confirmation_id: Secret


class Approval(Confirmation):
    decision: Literal["approve", "high_value", "decline"]
    acknowledgeBudget: bool = False


class Handoff(Input):
    key: Secret
    decision: Literal["view", "approve", "high_value", "decline"]
    acknowledgeBudget: bool = False
