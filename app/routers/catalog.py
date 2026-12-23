from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import booking as bk
from app import halls, views
from app.config import get_settings
from app.db import get_db
from app.models import Movie, Screen, Show, User
from app.security import optional_user

router = APIRouter(prefix="/api", tags=["catalog"])
DAYS_AHEAD = 7


@router.get("/config")
def config() -> dict:
    settings = get_settings()
    return {
        "demo": settings.demo_mode,
        "timezone": settings.cinema_timezone,
        "hold_seconds": settings.hold_seconds,
    }


@router.get("/movies")
def movies(db: Session = Depends(get_db)) -> list[dict]:
    """Every film with a show still to come, and when its next one starts."""
    now = db.scalar(select(func.statement_timestamp()))
    rows = db.execute(
        select(Movie, func.min(Show.starts_at), func.count(Show.id))
        .join(Show, Show.movie_id == Movie.id)
        .join(Screen, Screen.id == Show.screen_id)
        .where(
            Movie.active,
            Show.cancelled.is_(False),
            Show.starts_at > now,
            Show.starts_at < now + timedelta(days=DAYS_AHEAD),
            Screen.lab.is_(False),
        )
        .group_by(Movie.id)
        .order_by(func.min(Show.starts_at), Movie.id)
    ).all()
    return [{**views.movie_out(m), "next_show": first, "shows": count} for m, first, count in rows]


@router.get("/movies/{movie_id}")
def movie(movie_id: int, db: Session = Depends(get_db)) -> dict:
    film = db.get(Movie, movie_id)
    if film is None or not film.active:
        raise HTTPException(404, "This film does not exist")
    now = db.scalar(select(func.statement_timestamp()))
    rows = db.execute(
        select(Show, Screen)
        .join(Screen, Screen.id == Show.screen_id)
        .where(
            Show.movie_id == movie_id,
            Show.cancelled.is_(False),
            Show.starts_at > now,
            Show.starts_at < now + timedelta(days=DAYS_AHEAD),
            Screen.lab.is_(False),
        )
        .order_by(Show.starts_at)
    ).all()
    taken = views.taken_counts(db, [s.id for s, _ in rows])
    return {**views.movie_out(film), "shows": [views.show_out(s, sc, taken.get(s.id, 0)) for s, sc in rows]}


@router.get("/shows/{show_id}")
def show(show_id: int, db: Session = Depends(get_db)) -> dict:
    s, screen, film = bk.load_show(db, show_id)
    taken = views.taken_counts(db, [s.id])
    return {**views.show_out(s, screen, taken.get(s.id, 0), film), "layout": halls.layout(screen)}


@router.get("/shows/{show_id}/seats")
def seats(show_id: int, user: User | None = Depends(optional_user), db: Session = Depends(get_db)) -> dict:
    if db.get(Show, show_id) is None:
        raise HTTPException(404, "This show does not exist")
    return bk.seat_map(db, show_id, user.id if user else None)


@router.get("/featured")
def featured(db: Session = Depends(get_db)) -> dict:
    """The next show in the biggest hall, with its layout and seats. The home page draws it."""
    now = db.scalar(select(func.statement_timestamp()))
    row = db.execute(
        select(Show.id)
        .join(Screen, Screen.id == Show.screen_id)
        .where(
            Screen.lab.is_(False),
            Screen.name.in_(["Velvet", halls.STADIUM_NAME]),
            Show.cancelled.is_(False),
            Show.starts_at > now,
        )
        .order_by(Show.starts_at)
        .limit(1)
    ).scalar()
    if row is None:
        raise HTTPException(404, "No shows are scheduled")
    s, screen, film = bk.load_show(db, row)
    taken = views.taken_counts(db, [s.id])
    return {
        **views.show_out(s, screen, taken.get(s.id, 0), film),
        "layout": halls.layout(screen),
        "seats": bk.seat_map(db, s.id, None),
    }
