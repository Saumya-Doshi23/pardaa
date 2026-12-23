from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import booking as bk
from app import views
from app.db import get_db
from app.limits import take
from app.models import Movie, Screen, Show, Ticket, User
from app.schemas import ScanIn
from app.security import require

router = APIRouter(prefix="/api/gate", tags=["gate"])


@router.get("/shows")
def shows(user: User = Depends(require("usher", "admin")), db: Session = Depends(get_db)) -> list[dict]:
    """Shows that are on soon (or just started), with how many people are already in."""
    now = db.scalar(select(func.statement_timestamp()))
    rows = db.execute(
        select(Show, Screen, Movie)
        .join(Screen, Screen.id == Show.screen_id)
        .join(Movie, Movie.id == Show.movie_id)
        .where(
            Show.cancelled.is_(False),
            Screen.lab.is_(False),
            Show.starts_at > now - timedelta(hours=3),
            Show.starts_at < now + timedelta(days=2),
        )
        .order_by(Show.starts_at)
        .limit(30)
    ).all()
    counts = {
        sid: (valid, inside)
        for sid, valid, inside in db.execute(
            select(
                Ticket.show_id,
                func.count().filter(Ticket.status == "valid"),
                func.count().filter(Ticket.checked_in_at.is_not(None)),
            )
            .where(Ticket.show_id.in_([s.id for s, _, _ in rows]))
            .group_by(Ticket.show_id)
        )
    }
    out = []
    for show, screen, movie in rows:
        valid, inside = counts.get(show.id, (0, 0))
        out.append({**views.show_out(show, screen, 0, movie), "tickets": valid, "inside": inside})
    return out


@router.post("/scan")
def scan(
    body: ScanIn, user: User = Depends(require("usher", "admin")), db: Session = Depends(get_db)
) -> dict:
    take(db, f"scan:{user.id}", 600)
    return bk.check_in(db, user, body.code, body.show_id)
