"""Turning database rows into what the browser receives."""

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import booking as bk
from app import halls
from app.models import Booking, Movie, Screen, SeatClaim, Show, Ticket


def movie_out(m: Movie) -> dict:
    return {
        "id": m.id,
        "title": m.title,
        "year": m.year,
        "runtime_min": m.runtime_min,
        "genre": m.genre,
        "blurb": m.blurb,
        "palette": m.palette.split(","),
    }


def taken_counts(db: Session, show_ids: list[int]) -> dict[int, int]:
    """Seats that are sold or under a live hold, per show."""
    if not show_ids:
        return {}
    rows = db.execute(
        select(SeatClaim.show_id, func.count())
        .where(
            SeatClaim.show_id.in_(show_ids),
            (SeatClaim.state == "sold") | (SeatClaim.expires_at > func.statement_timestamp()),
        )
        .group_by(SeatClaim.show_id)
    )
    return dict(rows.tuples().all())


def show_out(show: Show, screen: Screen, taken: int, movie: Movie | None = None) -> dict:
    total = halls.seat_count(screen)
    out = {
        "id": show.id,
        "starts_at": show.starts_at,
        "cancelled": show.cancelled,
        "screen": screen.name,
        "screen_id": screen.id,
        "movie_id": show.movie_id,
        "total": total,
        "left": max(total - taken, 0),
        "from_price": min(t["price"] for t in screen.tiers),
    }
    if movie is not None:
        out["movie"] = movie_out(movie)
    return out


def booking_out(db: Session, booking: Booking, with_codes: bool = True) -> dict:
    show = db.get(Show, booking.show_id)
    movie = db.get(Movie, show.movie_id)
    screen = db.get(Screen, show.screen_id)
    now = db.scalar(select(func.statement_timestamp()))
    tickets = db.scalars(select(Ticket).where(Ticket.booking_id == booking.id).order_by(Ticket.seat)).all()
    if tickets:
        seats = [
            {
                "seat": t.seat,
                "price": t.price,
                "tier": halls.tier_name(screen, t.seat),
                "status": t.status,
                "checked_in_at": t.checked_in_at,
                **({"code": bk.ticket_code(t)} if with_codes and t.status == "valid" else {}),
            }
            for t in tickets
        ]
    else:
        claims = db.scalars(
            select(SeatClaim).where(SeatClaim.booking_id == booking.id).order_by(SeatClaim.seat)
        )
        seats = [
            {"seat": c.seat, "price": c.price, "tier": halls.tier_name(screen, c.seat)}
            for c in claims
        ]
    status = booking.status
    left = 0
    if status == "pending":
        left = max(int((booking.expires_at - now).total_seconds()), 0)
        if left == 0:
            status = "expired"
    return {
        "ref": booking.ref,
        "status": status,
        "amount": booking.amount,
        "refund": booking.refund,
        "seats": seats,
        "seconds_left": left,
        "created_at": booking.created_at,
        "paid_at": booking.paid_at,
        "cancelled_at": booking.cancelled_at,
        "show": show_out(show, screen, 0, movie),
        "can_cancel": status == "paid"
        and not show.cancelled
        and (show.starts_at - now).total_seconds() >= bk.FREE_CANCEL_HOURS * 3600
        and not any(t.checked_in_at for t in tickets),
    }


def when(value: datetime | None) -> str | None:
    return value.isoformat() if value else None
