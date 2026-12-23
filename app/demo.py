"""The public showcase: made-up people, one-click logins, a nightly reset."""

import random
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import exists, insert, select, text
from sqlalchemy.orm import Session

from app import booking as bk
from app import halls, seed
from app.config import get_settings
from app.models import Booking, Screen, SeatClaim, Show, Ticket, User

ACCOUNTS = {
    "asha": "asha@pardaa.demo",
    "ravi": "ravi@pardaa.demo",
    "usher": "gate@pardaa.demo",
    "admin": "admin@pardaa.demo",
}
COUNTER = "counter@pardaa.demo"  # the box office: owns the seats that were "already sold"
# A login nobody uses. Its presence says this database was filled by the demo.
MARKER = "demo-marker@pardaa.demo"


def not_in_demo() -> None:
    if get_settings().demo_mode:
        raise HTTPException(403, "This is switched off in the public demo")


def demo_is_safe(db: Session) -> bool:
    """Demo mode is on and the database is empty or was filled by the demo.

    Both the one-click logins and the nightly wipe depend on this, so switching
    DEMO_MODE on over a database that is in real use neither opens nor erases it.
    """
    if not get_settings().demo_mode:
        return False
    if db.scalar(select(exists().where(User.email.not_like("%@pardaa.demo"), User.role != "lab"))):
        return False
    if db.scalar(select(exists().where(User.email == MARKER))):
        return True
    return not db.scalar(select(exists().where(User.role != "lab")))


def person(db: Session, name: str, email: str, role: str = "user") -> User:
    user = User(name=name, email=email, role=role, password_hash=seed.unusable_hash())
    db.add(user)
    db.flush()
    return user


def fill_with_walk_ins(db: Session, counter: User) -> None:
    """Seats that were sold at the box office, so the halls look lived in."""
    rng = random.Random(42)
    shows = db.execute(
        select(Show, Screen)
        .join(Screen, Screen.id == Show.screen_id)
        .where(
            Screen.lab.is_(False),
            Show.starts_at > datetime.now(UTC),
            Show.starts_at < datetime.now(UTC) + timedelta(days=3),
        )
    ).all()
    for show, screen in shows:
        evening = show.starts_at.astimezone().hour >= 18
        target = rng.uniform(0.35, 0.75) if evening else rng.uniform(0.08, 0.35)
        prices = halls.seat_prices(screen)
        rows = halls.rows_of_seats(screen)
        taken: set[str] = set()
        while len(taken) < target * len(prices):
            row_seats = rng.choice(rows)
            size = min(rng.choice([1, 2, 2, 3, 4]), len(row_seats))
            start = rng.randint(0, len(row_seats) - size)
            group = row_seats[start : start + size]
            if taken.isdisjoint(group):
                taken.update(group)
                booking = Booking(
                    ref=bk.new_ref(),
                    user_id=counter.id,
                    show_id=show.id,
                    status="paid",
                    amount=sum(prices[s] for s in group),
                    paid_at=datetime.now(UTC),
                    expires_at=datetime.now(UTC),
                )
                db.add(booking)
                db.flush()
                db.execute(
                    insert(SeatClaim),
                    [
                        {
                            "show_id": show.id,
                            "seat": s,
                            "booking_id": booking.id,
                            "state": "sold",
                            "price": prices[s],
                        }
                        for s in group
                    ],
                )
                db.execute(
                    insert(Ticket),
                    [
                        {"booking_id": booking.id, "show_id": show.id, "seat": s, "price": prices[s]}
                        for s in group
                    ],
                )


def reset(db: Session) -> bool:
    """Wipe everything and load the demo again. Does nothing unless this is the demo."""
    if not demo_is_safe(db):
        return False
    db.execute(
        text(
            "TRUNCATE tickets, payments, seat_claims, bookings, shows, movies, screens, users, attempts "
            "RESTART IDENTITY CASCADE"
        )
    )
    seed.ensure_halls_and_films(db)
    seed.ensure_shows(db)
    seed.ensure_lab(db)
    person(db, "Demo marker", MARKER)
    counter = person(db, "Box office", COUNTER)
    person(db, "Admin", ACCOUNTS["admin"], "admin")
    person(db, "Gate usher", ACCOUNTS["usher"], "usher")
    asha = person(db, "Asha Mehta", ACCOUNTS["asha"])
    person(db, "Ravi Nair", ACCOUNTS["ravi"])
    fill_with_walk_ins(db, counter)
    db.flush()
    sample_booking(db, asha)
    db.commit()
    return True


def reset_if_empty(db: Session) -> bool:
    """Load the demo once, on a brand new database. Never wipes anything that has data."""
    if not get_settings().demo_mode or db.scalar(select(exists().where(User.id.is_not(None)))):
        return False
    return reset(db)


def next_to_each_other(db: Session, show: Show, taken: set[str]) -> list[str] | None:
    """Two free seats side by side, from the back of the hall forward."""
    seats = halls.layout(db.get(Screen, show.screen_id))["seats"]
    free = [x for x in seats if x["id"] not in taken]
    free_ids = {x["id"] for x in free}
    for x in sorted(free, key=lambda x: (-x.get("row_index", ord(x["row"][0])), x["number"])):
        right = next((y for y in seats if y["row"] == x["row"] and y["number"] == x["number"] + 1), None)
        if right and right["id"] in free_ids:
            return [x["id"], right["id"]]
    return None


def sample_booking(db: Session, user: User) -> None:
    """Asha already has tickets for tomorrow evening, so the tickets page is not empty."""
    show = db.scalar(
        select(Show)
        .join(Screen, Screen.id == Show.screen_id)
        .where(Screen.kind == "stadium", Show.starts_at > datetime.now(UTC) + timedelta(hours=26))
        .order_by(Show.starts_at)
        .offset(0)
    )
    if show is None:
        return
    taken = set(db.scalars(select(SeatClaim.seat).where(SeatClaim.show_id == show.id)))
    seats = next_to_each_other(db, show, taken)
    if not seats:
        return
    booking = bk.hold_seats(db, user, show.id, seats, seconds=60)
    bk.pay(db, user, booking.ref, "seed", decline=False)
