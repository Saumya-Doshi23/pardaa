"""Halls, films and the show times. Safe to run again and again."""

import os
import secrets
from datetime import datetime, time, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app import halls
from app.config import get_settings
from app.db import SessionLocal
from app.models import Booking, Movie, Screen, SeatClaim, Show, User
from app.security import hash_password

# The real venue. The numbers are placeholders: a stadium's seats come from halls.stadium_layout().
STADIUM = {
    "name": halls.STADIUM_NAME,
    "kind": "stadium",
    "rows": 1,
    "seats_per_row": 1,
    "aisle_after": 0,
    "width_m": halls.STAGE["width"],
    "first_row_m": 0.0,
    "tiers": [
        {"name": t["name"], "from_row": 0, "to_row": 0, "price": t["price"], "pitch": 1.0, "rake": 0.0}
        for t in halls.STADIUM_TIERS
    ],
}
# The cinema halls from the first version. They only exist for the automated tests (PARDAA_CLASSIC=1).
CLASSIC_SCREENS = [
    {"name": "Velvet", **halls.STANDARD, "tiers": halls.DEFAULT_TIERS},
    {"name": "Compact", **halls.COMPACT, "tiers": halls.COMPACT_TIERS},
]


def classic() -> bool:
    return os.environ.get("PARDAA_CLASSIC") == "1"

LAB_SCREEN = {
    "name": "Lab Hall",
    "rows": 4,
    "seats_per_row": 10,
    "aisle_after": 5,
    "width_m": 8.0,
    "first_row_m": 5.0,
    "tiers": [{"name": "Lab", "from_row": 0, "to_row": 3, "price": 10000, "pitch": 1.1, "rake": 0.25}],
    "lab": True,
}

# Made-up teams, so nobody is promised a real fixture. (title, year, minutes, format, palette, blurb)
# The palette is the scoreboard background, then the two team colours.
CONCERTS = [
    (
        "Sabarmati Strikers vs Gir Lions",
        2026,
        210,
        "T20 League",
        "#07142e,#2f6df6,#f2a900",
        "The riverside side meet the Saurashtra lions in a night match that the whole city wants to see.",
    ),
    (
        "Kutch Cyclones vs Narmada Knights",
        2026,
        210,
        "T20 League",
        "#0c1a26,#e5483c,#2fb59b",
        "Two sides that have never lost to each other at home. Something has to give under the lights.",
    ),
    (
        "Saurashtra Storm vs Malwa Mavericks",
        2026,
        480,
        "One Day",
        "#0d1222,#7c5cff,#ff8a2b",
        "A full 50-over day-night game. Bring a hat for the afternoon and a jacket for the evening.",
    ),
    (
        "Konkan Kraken vs Thar Tigers",
        2026,
        210,
        "T20 League",
        "#08202a,#12b5b0,#ffb300",
        "Coastal swing against desert pace. The toss will matter.",
    ),
    (
        "Ahmedabad Aces vs Deccan Dragons",
        2026,
        210,
        "T20 League",
        "#14102a,#d63384,#34c3ff",
        "The home side chase a fifth win in a row against the league's best bowling attack.",
    ),
    (
        "Sabarmati Strikers vs Kutch Cyclones",
        2026,
        210,
        "Semi-final",
        "#0b0f1e,#2f6df6,#e5483c",
        "Winner goes to the final. The old rivals meet again with a place in it at stake.",
    ),
]

# Short films released under open licences by the Blender Foundation and Studio.
MOVIES = [
    (
        "Tears of Steel",
        2012,
        12,
        "Sci-fi",
        "#0f2a3d,#2f8fa8,#ffb23e",
        "In a future Amsterdam, a small crew attempts one last experiment to stop an army of robots.",
    ),
    (
        "Sintel",
        2010,
        15,
        "Fantasy",
        "#2a1530,#c4513a,#f2c879",
        "A young woman travels far and wide to find the baby dragon she once befriended.",
    ),
    (
        "Big Buck Bunny",
        2008,
        10,
        "Comedy",
        "#173b1f,#7fbf4d,#f4e285",
        "A gentle giant rabbit has had enough of three rodent bullies and plans something clever.",
    ),
    (
        "Elephants Dream",
        2006,
        11,
        "Surreal",
        "#1c1b3a,#8a63d2,#f2a6c0",
        "Two strangers wander through a strange machine world where nothing is quite what it seems.",
    ),
    (
        "Spring",
        2019,
        8,
        "Fantasy",
        "#0f2e2a,#5fbf8f,#f5d36b",
        "A shepherd girl and her dog face the ancient spirits of the mountain to keep the seasons turning.",
    ),
    (
        "Cosmos Laundromat",
        2015,
        12,
        "Comedy",
        "#33172b,#e5546d,#8fd3f4",
        "A sheep named Franck meets a salesman with an unusual offer: many lives, one after another.",
    ),
]
SLOTS = {
    halls.STADIUM_NAME: [(19, 0)],
    "Velvet": [(10, 30), (14, 0), (18, 30), (21, 30)],
    "Compact": [(12, 0), (15, 30), (19, 0), (22, 0)],
}
DAYS = 7
LAB_USERS = 24


def ensure_halls_and_films(db: Session) -> None:
    for spec in [*(CLASSIC_SCREENS if classic() else [STADIUM]), LAB_SCREEN]:
        if db.scalar(select(Screen.id).where(Screen.name == spec["name"])) is None:
            db.add(Screen(**spec))
    if db.scalar(select(func.count()).select_from(Movie)) == 0:
        for title, year, minutes, genre, palette, blurb in MOVIES if classic() else CONCERTS:
            db.add(
                Movie(title=title, year=year, runtime_min=minutes, genre=genre, palette=palette, blurb=blurb)
            )
    db.flush()


def ensure_shows(db: Session) -> int:
    """Create the next week of show times that do not exist yet. Returns how many were added."""
    tz = ZoneInfo(get_settings().cinema_timezone)
    today = datetime.now(tz).date()
    films = db.scalars(select(Movie.id).where(Movie.active).order_by(Movie.id)).all()
    if not films:
        return 0
    added = 0
    for screen in db.scalars(select(Screen).where(Screen.lab.is_(False)).order_by(Screen.id)):
        slots = SLOTS.get(screen.name)
        if not slots:
            continue
        have = set(
            db.scalars(
                select(Show.starts_at).where(
                    Show.screen_id == screen.id, Show.starts_at > datetime.now(tz) - timedelta(days=1)
                )
            )
        )
        shift = 3 if screen.name == "Compact" else 0
        for d in range(DAYS):
            for slot, (hour, minute) in enumerate(slots):
                start = datetime.combine(today + timedelta(days=d), time(hour, minute), tz)
                if start in have:
                    continue
                film = films[(d + slot + shift) % len(films)]
                db.add(Show(movie_id=film, screen_id=screen.id, starts_at=start))
                added += 1
    db.flush()
    return added


@lru_cache
def unusable_hash() -> str:
    """One shared hash nobody knows the password of, for the accounts that never log in."""
    return hash_password(secrets.token_urlsafe(24))


def ensure_lab(db: Session) -> Show:
    """One show in the hall used by the Break-it page, far enough away to never start."""
    screen = db.scalar(select(Screen).where(Screen.lab.is_(True)))
    show = db.scalar(select(Show).where(Show.screen_id == screen.id))
    if show is None:
        film = db.scalar(select(Movie.id).order_by(Movie.id))
        show = Show(
            movie_id=film, screen_id=screen.id, starts_at=datetime.now(ZoneInfo("UTC")) + timedelta(days=3650)
        )
        db.add(show)
        db.flush()
    for n in range(1, LAB_USERS + 1):
        email = f"lab{n:02d}@pardaa.lab"
        if db.scalar(select(User.id).where(User.email == email)) is None:
            db.add(
                User(
                    name=f"Lab visitor {n}",
                    email=email,
                    role="lab",
                    password_hash=hash_password(secrets.token_urlsafe(24)),
                )
            )
    db.flush()
    return show


def sweep(db: Session) -> None:
    """Housekeeping: forget holds that ran out. Nothing depends on this running."""
    db.execute(
        delete(SeatClaim).where(SeatClaim.state == "held", SeatClaim.expires_at <= func.statement_timestamp())
    )
    db.execute(
        update(Booking)
        .where(Booking.status == "pending", Booking.expires_at <= func.statement_timestamp())
        .values(status="expired")
    )


def seed() -> None:
    with SessionLocal() as db:
        ensure_halls_and_films(db)
        ensure_shows(db)
        ensure_lab(db)
        password = os.environ.get("ADMIN_PASSWORD", "")
        if password and db.scalar(select(User.id).where(User.email == "admin@pardaa.demo")) is None:
            if len(password) < 12:
                raise SystemExit("ADMIN_PASSWORD must have at least 12 characters")
            db.add(
                User(
                    name="Admin",
                    email="admin@pardaa.demo",
                    role="admin",
                    password_hash=hash_password(password),
                )
            )
        db.commit()


if __name__ == "__main__":
    seed()
