import hashlib
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import booking as bk
from app import halls, views
from app.config import get_settings
from app.db import get_db
from app.models import Booking, Movie, Screen, SeatClaim, Show, Ticket, User
from app.schemas import MovieIn, ShowIn
from app.security import require

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require("admin"))])


def real_bookings():
    """Bookings made in the real halls (the Break-it hall does not count)."""
    return (
        select(Booking.id)
        .join(Show, Show.id == Booking.show_id)
        .join(Screen, Screen.id == Show.screen_id)
        .where(Screen.lab.is_(False))
    )


@router.get("/stats")
def stats(db: Session = Depends(get_db)) -> dict:
    ids = real_bookings().subquery()
    paid = (Booking.status == "paid") & Booking.id.in_(select(ids.c.id))
    revenue = db.scalar(select(func.coalesce(func.sum(Booking.amount), 0)).where(paid))
    tickets = db.scalar(
        select(func.count())
        .select_from(Ticket)
        .join(Booking, Booking.id == Ticket.booking_id)
        .where(paid, Ticket.status == "valid")
    )
    refunded = db.scalar(
        select(func.coalesce(func.sum(Booking.refund), 0)).where(Booking.id.in_(select(ids.c.id)))
    )
    inside = db.scalar(select(func.count()).where(Ticket.checked_in_at.is_not(None)))
    per_movie = db.execute(
        select(Movie.title, func.coalesce(func.sum(Booking.amount), 0), func.count(Booking.id))
        .join(Show, Show.movie_id == Movie.id)
        .join(Booking, (Booking.show_id == Show.id) & paid)
        .group_by(Movie.title)
        .order_by(func.sum(Booking.amount).desc())
    ).all()
    return {
        "revenue": int(revenue),
        "refunded": int(refunded),
        "tickets": tickets,
        "checked_in": inside,
        "by_movie": [{"title": t, "revenue": int(r), "bookings": n} for t, r, n in per_movie],
    }


@router.get("/shows")
def shows(db: Session = Depends(get_db)) -> list[dict]:
    now = db.scalar(select(func.statement_timestamp()))
    rows = db.execute(
        select(Show, Screen, Movie)
        .join(Screen, Screen.id == Show.screen_id)
        .join(Movie, Movie.id == Show.movie_id)
        .where(Screen.lab.is_(False), Show.starts_at > now - timedelta(hours=6))
        .order_by(Show.starts_at)
        .limit(120)
    ).all()
    ids = [s.id for s, _, _ in rows]
    taken = views.taken_counts(db, ids)
    sold = dict(
        db.execute(
            select(SeatClaim.show_id, func.count())
            .where(SeatClaim.show_id.in_(ids), SeatClaim.state == "sold")
            .group_by(SeatClaim.show_id)
        )
        .tuples()
        .all()
    )
    revenue = dict(
        db.execute(
            select(Booking.show_id, func.sum(Booking.amount))
            .where(Booking.show_id.in_(ids), Booking.status == "paid")
            .group_by(Booking.show_id)
        )
        .tuples()
        .all()
    )
    return [
        {
            **views.show_out(s, sc, taken.get(s.id, 0), m),
            "sold": sold.get(s.id, 0),
            "revenue": revenue.get(s.id, 0),
        }
        for s, sc, m in rows
    ]


@router.get("/screens")
def screens(db: Session = Depends(get_db)) -> list[dict]:
    rows = db.scalars(select(Screen).where(Screen.lab.is_(False)).order_by(Screen.id))
    return [{"id": s.id, "name": s.name, "seats": halls.seat_count(s)} for s in rows]


@router.post("/movies", status_code=201)
def add_movie(body: MovieIn, db: Session = Depends(get_db)) -> dict:
    # Without chosen colours the poster takes its colours from the title.
    h = hashlib.sha256(body.title.encode()).digest()
    palette = body.palette or [
        f"#{h[0] // 4:02x}{h[1] // 4:02x}{h[2] // 3:02x}",
        f"#{128 + h[3] // 2:02x}{60 + h[4] // 2:02x}{h[5]:02x}",
        "#ffb23e",
    ]
    movie = Movie(**body.model_dump(exclude={"palette"}), palette=",".join(palette))
    db.add(movie)
    db.commit()
    return views.movie_out(movie)


@router.post("/shows", status_code=201)
def add_show(body: ShowIn, db: Session = Depends(get_db)) -> dict:
    movie, screen = db.get(Movie, body.movie_id), db.get(Screen, body.screen_id)
    if movie is None or screen is None or screen.lab:
        raise HTTPException(404, "Choose a film and a hall from the lists")
    if body.starts_at.tzinfo is None:
        raise HTTPException(422, "The start time needs a timezone")
    now = db.scalar(select(func.statement_timestamp()))
    if body.starts_at <= now:
        raise HTTPException(422, "A show has to start in the future")
    # Halls are reused with 20 minutes between films.
    start, end = body.starts_at, body.starts_at + timedelta(minutes=movie.runtime_min + 20)
    clash = db.scalar(
        select(Show.id)
        .join(Movie, Movie.id == Show.movie_id)
        .where(
            Show.screen_id == screen.id,
            Show.cancelled.is_(False),
            Show.starts_at < end,
            Show.starts_at + func.make_interval(0, 0, 0, 0, 0, Movie.runtime_min + 20) > start,
        )
    )
    if clash:
        raise HTTPException(409, f"{screen.name} is already in use around that time")
    show = Show(movie_id=movie.id, screen_id=screen.id, starts_at=body.starts_at)
    db.add(show)
    db.commit()
    return views.show_out(show, screen, 0, movie)


@router.post("/shows/{show_id}/cancel")
def cancel_show(show_id: int, db: Session = Depends(get_db)) -> dict:
    return {"refunded_bookings": bk.cancel_show(db, show_id)}


@router.get("/bookings")
def bookings(db: Session = Depends(get_db)) -> list[dict]:
    rows = db.execute(
        select(Booking, User.name, Movie.title, Show.starts_at)
        .join(User, User.id == Booking.user_id)
        .join(Show, Show.id == Booking.show_id)
        .join(Movie, Movie.id == Show.movie_id)
        .join(Screen, Screen.id == Show.screen_id)
        .where(
            Screen.lab.is_(False),
            Booking.status.in_(["paid", "cancelled"]),
            User.email != "counter@pardaa.demo",
        )
        .order_by(Booking.created_at.desc())
        .limit(50)
    ).all()
    seats = {}
    for b_id, seat in db.execute(
        select(Ticket.booking_id, Ticket.seat)
        .where(Ticket.booking_id.in_([b.id for b, *_ in rows]))
        .order_by(Ticket.seat)
    ):
        seats.setdefault(b_id, []).append(seat)
    return [
        {
            "ref": b.ref,
            "status": b.status,
            "amount": b.amount,
            "refund": b.refund,
            "customer": name,
            "movie": title,
            "starts_at": starts,
            "seats": seats.get(b.id, []),
            "created_at": b.created_at,
        }
        for b, name, title, starts in rows
    ]


@router.get("/info")
def info() -> dict:
    settings = get_settings()
    return {
        "hold_seconds": settings.hold_seconds,
        "gate_window": settings.gate_window,
        "demo": settings.demo_mode,
    }
