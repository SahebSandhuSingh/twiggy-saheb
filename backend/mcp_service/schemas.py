"""Strict tool arguments and explicit projections of the commerce API's public fields."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AliasGenerator,
    BaseModel,
    ConfigDict,
    Field,
    computed_field,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel
from pydantic.json_schema import SkipJsonSchema

from ..models import Diet, DishID, Input, Money, Quantity, Secret, allergens

VenueID = Annotated[str, Field(pattern=r"^R[0-9]{3}$")]
Rating = Annotated[float, Field(ge=0, le=5)]
Spice = Annotated[int, Field(ge=0, le=5)]
Term = Annotated[str, Field(min_length=1, max_length=96, pattern="[A-Za-z0-9]")]
Omitted = SkipJsonSchema[None]
Status = Literal["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]


class Empty(Input):
    pass


class Restrictions(Input):
    diet: Diet | Omitted = None
    exclude_allergens: list[str] = Field(default_factory=list, max_length=30)
    max_total: Money | Omitted = Field(
        None, description="Hard limit in rupees for the entire order."
    )
    max_eta_minutes: Annotated[int, Field(ge=1, le=1440)] | Omitted = None

    @field_validator("exclude_allergens")
    @classmethod
    def exclusions(cls, value):
        return allergens(value)


class Filters(Restrictions):
    query: Term | Omitted = None
    dish: Term | Omitted = None
    veg: bool = False
    min_price: int = Field(0, ge=0, le=1000000)
    max_price: Money | Omitted = Field(None, description="Maximum rupees per portion.")
    min_dish_rating: Rating = 0
    min_spice: Spice = 0
    max_spice: Spice = 5
    quantity: Quantity = 1
    sort: Literal["recommended", "price", "fastest", "rating"] = "recommended"


class Search(Filters):
    city: Term | Omitted = Field(None, description="Must match the account's delivery city.")
    cuisine: Term | Omitted = None
    restaurant: Term | Omitted = None
    min_rating: Rating = 0
    open_only: bool = True
    offset: int = Field(0, ge=0, le=2**53 - 1)
    limit: int = Field(10, ge=1, le=25)


class Menu(Filters):
    restaurant_id: VenueID


class Preview(Input):
    version: Annotated[int, Field(ge=0)] | Omitted = Field(
        None, description="Cart version last seen. Omit for current."
    )


class AddItem(Restrictions, Preview):
    dish_id: DishID
    quantity: Quantity = 1
    switch_restaurant: bool = Field(
        False, description="Requires explicit permission and current version to replace the cart."
    )

    @model_validator(mode="after")
    def switching(self):
        if self.switch_restaurant and self.version is None:
            raise ValueError("Provide current cart version")
        return self


class RemoveItem(Input):
    dish_id: DishID
    version: int = Field(ge=0)


class SwapItem(RemoveItem, Restrictions):
    replacement_id: DishID


class SetItem(RemoveItem, Restrictions):
    quantity: Quantity


class Order(Input):
    order_id: str = Field(
        pattern="^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )


class Output(BaseModel):
    model_config = ConfigDict(
        alias_generator=AliasGenerator(validation_alias=to_camel),
        validate_by_name=True,
        extra="forbid",
        allow_inf_nan=False,
    )


class Restaurant(Output):
    restaurant_id: VenueID = Field(validation_alias="id")
    name: str


class Venue(Restaurant):
    city: str
    cuisine: str
    rating: Rating
    price_band: int
    open_hours: str
    is_open: bool
    distance_km: float
    travel_minutes: int


class Line(Output):
    dish_id: DishID
    name: str
    quantity: Quantity
    price: float
    total: float
    veg_type: Literal["veg", "egg", "nonveg"]
    jain_friendly: bool
    allergens: list[str]
    spice_level: Spice
    prep_minutes: int


class Dish(Line):
    dish_id: DishID = Field(validation_alias="id")
    rating: Rating
    eta_minutes: int
    eligible: bool
    reasons: list[str]
    conflicting_allergens: list[str]


class Match(Venue):
    matching_count: int
    matches: list[Dish]


class Results(Output):
    city: str
    budget: float
    quantity: Quantity
    total: int
    offset: int
    restaurants: list[Match]
    excluded: dict[str, int]
    blocked_by: Literal["SEARCH", "CLOSED", "DIET", "ALLERGEN", "SPICE", "LIMITS"] | None = None
    explanation: str | None = None


class MenuResult(Output):
    restaurant: Venue
    items: list[Dish]
    matching_count: int


class Limits(Output):
    diet: Diet | None = None
    exclude_allergens: list[str] = Field(default_factory=list, validation_alias="exclude")
    max_total: Money | None = None
    max_eta_minutes: int | None = Field(None, validation_alias="maxEta")


class Cart(Output):
    version: int
    restaurant: Restaurant | None
    lines: list[Line]
    constraints: Limits
    total: float
    eta_minutes: int
    travel_minutes: int
    address: str
    city: str
    budget: float
    over_budget: bool
    high_value: bool
    problems: list[str]

    @computed_field
    @property
    def warnings(self) -> list[str]:
        messages = self.problems.copy()
        if self.over_budget:
            messages.append("Above saved budget. Browser acknowledgement required.")
        if self.high_value:
            messages.append("Above ₹2,000. A separate second approval is required.")
        return messages


class PreviewResult(Output):
    cart: Cart
    confirmation_id: Secret
    expires_at: datetime
    approval_url: str | None = None
    approval_required: bool
    approval_steps: list[str]


class Event(Output):
    status: Status
    at: datetime


class Receipt(Output):
    order_id: UUID = Field(validation_alias="id")
    cart: Cart
    status: Status
    created_at: datetime
    events: list[Event]
    can_cancel: bool
    eta_minutes: int


class Summary(Output):
    order_id: UUID = Field(validation_alias="id")
    restaurant: Restaurant
    total: float
    status: Status
    created_at: datetime


class History(Output):
    orders: list[Summary]


class Failure(Output):
    code: str
    error: str
    recovery: str
    version: int | None = None
