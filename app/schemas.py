from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints


def valid_email(value: str) -> str:
    value = value.strip().lower()
    local, _, domain = value.partition("@")
    if not local or "." not in domain or " " in value or len(value) > 254:
        raise ValueError("Enter a valid email address")
    return value


def valid_password(value: str) -> str:
    if len(value) < 8:
        raise ValueError("Password needs at least 8 characters")
    if len(value.encode()) > 72:
        raise ValueError("Password is too long")
    return value


Email = Annotated[str, AfterValidator(valid_email)]
Password = Annotated[str, AfterValidator(valid_password)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
Seat = Annotated[str, StringConstraints(pattern=r"^[A-Z][0-9]{1,2}(-[A-Z][0-9]{1,2})?$")]
Hex = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RegisterIn(Strict):
    name: Name
    email: Email
    password: Password


class LoginIn(Strict):
    email: Email
    password: str = Field(max_length=200)


class DemoLoginIn(Strict):
    who: Literal["asha", "ravi", "usher", "admin"]


class MeOut(BaseModel):
    name: str
    email: str
    role: str
    demo: bool


class TokenOut(MeOut):
    access_token: str


class HoldIn(Strict):
    seats: list[Seat] = Field(min_length=1, max_length=20)


class PayIn(Strict):
    # The payment screen is a sandbox: this picks what the pretend bank answers.
    outcome: Literal["success", "decline"] = "success"


class ScanIn(Strict):
    code: str = Field(max_length=200)
    show_id: int


class MovieIn(Strict):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    year: int = Field(ge=1888, le=2100)
    runtime_min: int = Field(ge=1, le=400)
    genre: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=40)]
    blurb: Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=600)]
    palette: Annotated[list[Hex], Field(min_length=3, max_length=3)] | None = None


class ShowIn(Strict):
    movie_id: int
    screen_id: int
    starts_at: datetime


class RaceIn(Strict):
    scenario: Literal["same-seat", "groups", "expiry", "double-pay"]
    people: int = Field(default=20, ge=2, le=24)
