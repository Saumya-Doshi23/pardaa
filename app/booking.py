"""Holding seats, paying, tickets, check-in and cancelling.

The one rule everything here protects: a seat in a show belongs to at most one
person. It is enforced by the database (a unique pair on show and seat), and the
code below only has to take the seats all together or not at all.
"""

import base64
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app import halls
from app.config import get_settings
from app.models import Booking, Movie, Payment, Screen, SeatClaim, Show, Ticket, User

MAX_SEATS = 6
MAX_OPEN_HOLDS = 3  # shows one person can be holding seats in at the same time
FREE_CANCEL_HOURS = 2
REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I to misread


class SeatsTaken(Exception):
    def __init__(self, seats: list[str]):
        self.seats = seats
        names = ", ".join(seats)
        super().__init__(f"{names} {'was' if len(seats) == 1 else 'were'} just taken by someone else")


def db_now(db: Session) -> datetime:
    return db.scalar(select(func.statement_timestamp()))


def new_ref() -> str:
    return "PRD-" + "".join(secrets.choice(REF_ALPHABET) for _ in range(6))


# ---------------------------------------------------------------- seats


def seat_map(db: Session, show_id: int, user_id: int | None) -> dict:
    """Who has what right now. A hold that ran out counts as free."""
    rows = db.execute(
        select(SeatClaim.seat, SeatClaim.state, SeatClaim.expires_at, Booking.user_id, Booking.ref)
        .join(Booking, Booking.id == SeatClaim.booking_id)
        .where(
            SeatClaim.show_id == show_id,
            (SeatClaim.state == "sold") | (SeatClaim.expires_at > func.statement_timestamp()),
        )
    ).all()
    sold, held, mine, mine_paid = [], [], [], []
    ref, until = None, None
    for seat, state, expires_at, owner, booking_ref in rows:
        if user_id is not None and owner == user_id:
            if state == "held":
                mine.append(seat)
                ref, until = booking_ref, expires_at
            else:
                mine_paid.append(seat)
        elif state == "sold":
            sold.append(seat)
        else:
            held.append(seat)
    return {
        "sold": sorted(sold),
        "held": sorted(held),
        "mine": sorted(mine),
        "mine_paid": sorted(mine_paid),
        "hold_ref": ref,
        "hold_until": until,
    }


def load_show(db: Session, show_id: int) -> tuple[Show, Screen, Movie]:
    row = db.execute(
        select(Show, Screen, Movie)
        .join(Screen, Screen.id == Show.screen_id)
        .join(Movie, Movie.id == Show.movie_id)
        .where(Show.id == show_id)
    ).first()
    if row is None:
        raise HTTPException(404, "This show does not exist")
    return row.Show, row.Screen, row.Movie


def release_holds(db: Session, user_id: int, show_id: int) -> None:
    """Drop this person's unpaid seats in a show (used before choosing again)."""
    pending = select(Booking.id).where(
        Booking.user_id == user_id, Booking.show_id == show_id, Booking.status == "pending"
    )
    db.execute(delete(SeatClaim).where(SeatClaim.booking_id.in_(pending), SeatClaim.state == "held"))
    db.execute(update(Booking).where(Booking.id.in_(pending)).values(status="expired"))


def hold_seats(
    db: Session, user: User, show_id: int, seats: list[str], seconds: int | None = None
) -> Booking:
    """Reserve seats for a few minutes, all of them or none.

    One statement tries to take every seat. A seat nobody has, or one whose hold has run
    out, is taken; anything else is left alone. If even one seat is not ours afterwards
    the whole attempt is undone, so nobody ends up with half a group.
    """
    show, screen, _ = load_show(db, show_id)
    seats = sorted(set(seats))  # one fixed order, so two people never wait on each other in a circle
    if not 1 <= len(seats) <= MAX_SEATS:
        raise HTTPException(422, f"Pick between 1 and {MAX_SEATS} seats")
    prices = halls.seat_prices(screen)
    unknown = [s for s in seats if s not in prices]
    if unknown:
        raise HTTPException(422, f"There is no seat {', '.join(unknown)} in this hall")
    now = db_now(db)
    if show.cancelled:
        raise HTTPException(409, "This show was cancelled")
    if show.starts_at <= now:
        raise HTTPException(409, "This show has already started")

    # Other people may hold seats while we check: the user's row serialises their own requests.
    db.execute(select(User.id).where(User.id == user.id).with_for_update(key_share=True))
    others = db.scalar(
        select(func.count(func.distinct(Booking.show_id))).where(
            Booking.user_id == user.id,
            Booking.status == "pending",
            Booking.expires_at > now,
            Booking.show_id != show_id,
        )
    )
    if others >= MAX_OPEN_HOLDS:
        raise HTTPException(
            409, "You are holding seats in 3 other shows. Pay for one or let it expire first."
        )

    release_holds(db, user.id, show_id)
    seconds = get_settings().hold_seconds if seconds is None else seconds
    expires_at = now + timedelta(seconds=seconds)
    booking = Booking(
        ref=new_ref(),
        user_id=user.id,
        show_id=show_id,
        amount=sum(prices[s] for s in seats),
        expires_at=expires_at,
    )
    db.add(booking)
    db.flush()

    claim = insert(SeatClaim).values(
        [
            {
                "show_id": show_id,
                "seat": s,
                "booking_id": booking.id,
                "state": "held",
                "expires_at": expires_at,
                "price": prices[s],
            }
            for s in seats
        ]
    )
    claim = claim.on_conflict_do_update(
        constraint="one_claim_per_seat",
        set_={
            "booking_id": claim.excluded.booking_id,
            "expires_at": claim.excluded.expires_at,
            "price": claim.excluded.price,
        },
        # Only a hold that has run out can be taken over. A sold seat or a live hold stays put.
        where=(SeatClaim.state == "held") & (SeatClaim.expires_at <= func.statement_timestamp()),
    ).returning(SeatClaim.seat)
    got = set(db.scalars(claim))
    if got != set(seats):
        db.rollback()
        raise SeatsTaken(sorted(set(seats) - got))
    db.commit()
    return booking


def release(db: Session, user: User, ref: str) -> None:
    booking = own_booking(db, user, ref, lock=True)
    if booking.status == "pending":
        db.execute(delete(SeatClaim).where(SeatClaim.booking_id == booking.id, SeatClaim.state == "held"))
        booking.status = "expired"
    db.commit()


def own_booking(db: Session, user: User, ref: str, lock: bool = False) -> Booking:
    query = select(Booking).where(Booking.ref == ref, Booking.user_id == user.id)
    booking = db.scalar(query.with_for_update() if lock else query)
    if booking is None:
        raise HTTPException(404, "Booking not found")
    return booking


# ---------------------------------------------------------------- paying


@dataclass
class PayResult:
    booking: Booking
    paid: bool
    reason: str = ""


def pay(db: Session, user: User, ref: str, key: str, decline: bool) -> PayResult:
    """Take the (pretend) payment and turn the held seats into tickets.

    The booking row is locked first, so two taps of "Pay" at the same moment are handled one
    after the other: the second sees the first one's answer and returns it instead of charging again.
    """
    booking = own_booking(db, user, ref, lock=True)
    earlier = db.scalar(select(Payment).where(Payment.booking_id == booking.id, Payment.key == key))
    if earlier:
        db.rollback()
        return PayResult(booking, earlier.status == "paid", earlier.reason)
    if booking.status == "paid":
        raise HTTPException(409, "This booking is already paid")
    now = db_now(db)
    if booking.status != "pending" or booking.expires_at <= now:
        db.execute(delete(SeatClaim).where(SeatClaim.booking_id == booking.id, SeatClaim.state == "held"))
        booking.status = "expired"
        db.commit()
        raise HTTPException(
            409, "Your hold ended before payment. No money was taken. Choose your seats again."
        )
    claims = db.scalars(
        select(SeatClaim).where(SeatClaim.booking_id == booking.id).order_by(SeatClaim.seat).with_for_update()
    ).all()
    if not claims or any(c.state != "held" or c.expires_at <= now for c in claims):
        booking.status = "expired"
        db.commit()
        raise HTTPException(409, "Your seats were released. No money was taken. Choose your seats again.")

    if decline:
        reason = "The bank declined this payment (sandbox)"
        db.add(
            Payment(booking_id=booking.id, key=key, status="declined", amount=booking.amount, reason=reason)
        )
        db.commit()
        return PayResult(booking, False, reason)

    db.add(Payment(booking_id=booking.id, key=key, status="paid", amount=booking.amount))
    booking.status, booking.paid_at = "paid", now
    for claim in claims:
        claim.state, claim.expires_at = "sold", None
        db.add(Ticket(booking_id=booking.id, show_id=booking.show_id, seat=claim.seat, price=claim.price))
    db.commit()
    return PayResult(booking, True)


# ---------------------------------------------------------------- cancelling


def cancel_paid(db: Session, user: User, ref: str, force: bool = False) -> Booking:
    """Cancel a paid booking and free the seats. Full refund up to two hours before the show."""
    booking = own_booking(db, user, ref, lock=True)
    return _cancel(db, booking, force)


def _cancel(db: Session, booking: Booking, force: bool) -> Booking:
    if booking.status != "paid":
        raise HTTPException(409, "Only a paid booking can be cancelled")
    show = db.get(Show, booking.show_id)
    now = db_now(db)
    if not force and show.starts_at - now < timedelta(hours=FREE_CANCEL_HOURS):
        raise HTTPException(409, f"Tickets can be cancelled up to {FREE_CANCEL_HOURS} hours before the show")
    used = db.scalar(
        select(func.count()).where(Ticket.booking_id == booking.id, Ticket.checked_in_at.is_not(None))
    )
    if used:
        raise HTTPException(409, "A ticket from this booking was already scanned at the gate")
    db.execute(update(Ticket).where(Ticket.booking_id == booking.id).values(status="void"))
    db.execute(delete(SeatClaim).where(SeatClaim.booking_id == booking.id))
    booking.status, booking.cancelled_at, booking.refund = "cancelled", now, booking.amount
    db.commit()
    return booking


def cancel_show(db: Session, show_id: int) -> int:
    """The cinema cancels a show: every paid booking is refunded and every hold dropped."""
    show = db.scalar(select(Show).where(Show.id == show_id).with_for_update())
    if show is None:
        raise HTTPException(404, "This show does not exist")
    show.cancelled = True
    db.execute(delete(SeatClaim).where(SeatClaim.show_id == show_id, SeatClaim.state == "held"))
    refunded = 0
    for booking in db.scalars(select(Booking).where(Booking.show_id == show_id).with_for_update()):
        if booking.status == "pending":
            booking.status = "expired"
        elif booking.status == "paid":
            db.execute(update(Ticket).where(Ticket.booking_id == booking.id).values(status="void"))
            db.execute(delete(SeatClaim).where(SeatClaim.booking_id == booking.id))
            booking.status, booking.cancelled_at, booking.refund = "cancelled", db_now(db), booking.amount
            refunded += 1
    db.commit()
    return refunded


# ---------------------------------------------------------------- tickets and the gate


def _ticket_key() -> bytes:
    return hmac.new(get_settings().jwt_secret.encode(), b"pardaa-ticket", hashlib.sha256).digest()


def _sign(ticket_id: int, show_id: int, seat: str) -> str:
    digest = hmac.new(_ticket_key(), f"{ticket_id}:{show_id}:{seat}".encode(), hashlib.sha256).digest()
    return base64.b32encode(digest)[:16].decode().lower()


def ticket_code(ticket: Ticket) -> str:
    """The text inside the QR code. Anyone can read it, nobody can make one up."""
    return f"PRD1.{ticket.id}.{ticket.show_id}.{ticket.seat}.{_sign(ticket.id, ticket.show_id, ticket.seat)}"


def parse_code(code: str) -> tuple[int, int, str] | None:
    """The ticket id, show and seat in a genuine code, or None for anything else."""
    parts = code.strip().split(".")
    if len(parts) != 5 or parts[0] != "PRD1":
        return None
    try:
        ticket_id, show_id, seat = int(parts[1]), int(parts[2]), parts[3]
    except ValueError:
        return None
    if not halls.SEAT_RE.match(seat) or not hmac.compare_digest(parts[4], _sign(ticket_id, show_id, seat)):
        return None
    return ticket_id, show_id, seat


def check_in(db: Session, usher: User, code: str, gate_show_id: int) -> dict:
    """Let someone in. A ticket works once: the update only matches while nobody has used it."""
    fake = {"result": "fake", "message": "Not a genuine Pardaa ticket"}
    parsed = parse_code(code)
    if parsed is None:
        return fake
    ticket_id, show_id, seat = parsed
    row = db.execute(
        select(Ticket, Booking, User, Show, Movie, Screen)
        .join(Booking, Booking.id == Ticket.booking_id)
        .join(User, User.id == Booking.user_id)
        .join(Show, Show.id == Ticket.show_id)
        .join(Movie, Movie.id == Show.movie_id)
        .join(Screen, Screen.id == Show.screen_id)
        .where(Ticket.id == ticket_id)
    ).first()
    if row is None or row.Ticket.show_id != show_id or row.Ticket.seat != seat:
        return fake
    ticket, holder, show, movie, screen = row.Ticket, row.User, row.Show, row.Movie, row.Screen
    info = {
        "seat": ticket.seat,
        "tier": halls.tier_name(screen, ticket.seat),
        "holder": holder.name,
        "movie": movie.title,
        "screen": screen.name,
        "starts_at": show.starts_at,
    }
    if ticket.status != "valid":
        return {"result": "void", "message": "This ticket was cancelled and refunded", **info}
    if show.cancelled:
        return {"result": "void", "message": "This show was cancelled", **info}
    if ticket.show_id != gate_show_id:
        return {
            "result": "wrong_show",
            "message": f"This ticket is for {movie.title}, a different show",
            **info,
        }
    window = get_settings().gate_window
    now = db_now(db)
    if window:
        if now < show.starts_at - timedelta(minutes=window):
            return {"result": "early", "message": f"Gates open {window} minutes before the show", **info}
        if now > show.starts_at + timedelta(minutes=movie.runtime_min + 30):
            return {"result": "late", "message": "This show is over", **info}
    taken = db.execute(
        update(Ticket)
        .where(Ticket.id == ticket.id, Ticket.checked_in_at.is_(None), Ticket.status == "valid")
        .values(checked_in_at=func.statement_timestamp(), checked_in_by=usher.id)
        .returning(Ticket.checked_in_at)
    ).scalar()
    db.commit()
    if taken is None:
        earlier = db.scalar(select(Ticket.checked_in_at).where(Ticket.id == ticket.id))
        return {"result": "used", "message": "Already used", "used_at": earlier, **info}
    return {"result": "ok", "message": "Welcome in", "used_at": taken, **info}
