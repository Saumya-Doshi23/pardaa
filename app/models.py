from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

# Money is stored as whole paise, so there are no rounding errors.


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(String(72))
    role: Mapped[str] = mapped_column(String(10), default="user")  # user, usher, admin
    token_version: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Attempt(Base):
    """One counted try at something that must be rate limited."""

    __tablename__ = "attempts"
    __table_args__ = (Index("attempts_key_at", "key", "at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(120))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.statement_timestamp())


class Movie(Base):
    __tablename__ = "movies"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(80))
    year: Mapped[int]
    runtime_min: Mapped[int]
    genre: Mapped[str] = mapped_column(String(40))
    blurb: Mapped[str] = mapped_column(Text)
    # Three colours (hex, comma separated) that paint the poster and the screen in the 3D hall.
    palette: Mapped[str] = mapped_column(String(40), default="#8e1f36,#ffb23e,#1b1030")
    active: Mapped[bool] = mapped_column(default=True)


class Screen(Base):
    """A hall. Rows are lettered from the front (A, B, ...), seats are numbered from the left."""

    __tablename__ = "screens"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    rows: Mapped[int]
    seats_per_row: Mapped[int]
    aisle_after: Mapped[int]  # seat number after which the centre aisle sits, 0 for none
    width_m: Mapped[float]  # width of the picture
    first_row_m: Mapped[float]  # distance from the picture to row A
    # [{"name", "from_row", "to_row", "price", "pitch"}] with 0-based row numbers
    tiers: Mapped[list] = mapped_column(JSON)
    lab: Mapped[bool] = mapped_column(default=False)  # the hall used by the Break-it page
    # "hall" or "stadium"
    kind: Mapped[str] = mapped_column(String(10), default="hall", server_default="hall")


class Show(Base):
    __tablename__ = "shows"
    __table_args__ = (Index("shows_start", "starts_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"))
    screen_id: Mapped[int] = mapped_column(ForeignKey("screens.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    cancelled: Mapped[bool] = mapped_column(default=False)


class Booking(Base):
    __tablename__ = "bookings"
    __table_args__ = (
        CheckConstraint("status IN ('pending','paid','cancelled','expired')", name="known_status"),
        Index("bookings_user", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    ref: Mapped[str] = mapped_column(String(12), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    show_id: Mapped[int] = mapped_column(ForeignKey("shows.id"))
    status: Mapped[str] = mapped_column(String(10), default="pending")
    amount: Mapped[int] = mapped_column(BigInteger)
    refund: Mapped[int] = mapped_column(BigInteger, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.statement_timestamp()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SeatClaim(Base):
    """A seat that is held or sold. The unique pair is what makes a double booking impossible."""

    __tablename__ = "seat_claims"
    __table_args__ = (
        UniqueConstraint("show_id", "seat", name="one_claim_per_seat"),
        CheckConstraint("state IN ('held','sold')", name="known_state"),
        CheckConstraint("(state = 'held') = (expires_at IS NOT NULL)", name="only_holds_expire"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    show_id: Mapped[int] = mapped_column(ForeignKey("shows.id"))
    seat: Mapped[str] = mapped_column(String(10))
    booking_id: Mapped[int] = mapped_column(ForeignKey("bookings.id"), index=True)
    state: Mapped[str] = mapped_column(String(4), default="held")
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    price: Mapped[int] = mapped_column(BigInteger)


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (UniqueConstraint("booking_id", "key", name="one_payment_per_key"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("bookings.id"))
    key: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(10))  # paid, declined
    amount: Mapped[int] = mapped_column(BigInteger)
    reason: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.statement_timestamp()
    )


class Ticket(Base):
    """One per seat of a paid booking. The QR code carries its id and a signature."""

    __tablename__ = "tickets"
    __table_args__ = (
        # A seat has at most one valid ticket; cancelled ones stay as history.
        Index("one_valid_ticket", "show_id", "seat", unique=True, postgresql_where=text("status = 'valid'")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    booking_id: Mapped[int] = mapped_column(ForeignKey("bookings.id"), index=True)
    show_id: Mapped[int] = mapped_column(ForeignKey("shows.id"))
    seat: Mapped[str] = mapped_column(String(10))
    price: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(10), default="valid")  # valid, void
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    checked_in_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
