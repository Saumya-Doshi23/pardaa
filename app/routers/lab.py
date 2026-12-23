"""The Break-it page: many visitors fight over the same seats, and the database settles it."""

import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from app import booking as bk
from app import seed
from app.db import SessionLocal, get_db
from app.limits import take
from app.models import Booking, Payment, SeatClaim, Show, Ticket, User
from app.schemas import RaceIn
from app.security import current_user

router = APIRouter(prefix="/api/lab", tags=["lab"])


def lab_show(db: Session) -> Show:
    return seed.ensure_lab(db)


def lab_users(db: Session, count: int) -> list[int]:
    ids = db.scalars(select(User.id).where(User.role == "lab").order_by(User.id).limit(count)).all()
    return list(ids)


def clean(db: Session, show_id: int) -> None:
    """Empty the Break-it hall before each experiment."""
    ids = select(Booking.id).where(Booking.show_id == show_id)
    db.execute(delete(Ticket).where(Ticket.booking_id.in_(ids)))
    db.execute(delete(Payment).where(Payment.booking_id.in_(ids)))
    db.execute(delete(SeatClaim).where(SeatClaim.show_id == show_id))
    db.execute(delete(Booking).where(Booking.show_id == show_id))
    db.commit()


def run_together(jobs: list) -> list:
    """Start every job at the same instant, each with its own database connection."""
    gate = threading.Barrier(len(jobs))

    def go(job):
        with SessionLocal() as session:
            gate.wait(timeout=20)
            started = time.perf_counter()
            try:
                outcome = job(session)
            except Exception as error:  # a refusal is a normal answer here
                session.rollback()
                outcome = error
            return outcome, round((time.perf_counter() - started) * 1000)

    with ThreadPoolExecutor(len(jobs)) as pool:
        return list(pool.map(go, jobs))


def answer(who: str, outcome, took: int, win: str = "Got it") -> dict:
    if isinstance(outcome, HTTPException):
        return {"who": who, "ok": False, "message": str(outcome.detail), "ms": took}
    if isinstance(outcome, bk.SeatsTaken):
        return {"who": who, "ok": False, "message": "Seat already taken", "ms": took}
    if isinstance(outcome, Exception):
        raise outcome
    return {"who": who, "ok": True, "message": win, "ms": took}


def same_seat(db: Session, show: Show, ids: list[int]) -> dict:
    def job(uid):
        def run(session):
            return bk.hold_seats(session, session.get(User, uid), show.id, ["B5"])

        return run

    results = run_together([job(u) for u in ids])
    rows = [answer(f"Visitor {i + 1:02d}", o, t) for i, (o, t) in enumerate(results)]
    holders = db.scalar(select(func.count()).where(SeatClaim.show_id == show.id, SeatClaim.seat == "B5"))
    return {
        "title": f"{len(ids)} visitors tap seat B5 in the same instant",
        "results": rows,
        "proof": {
            "label": "Rows in the database holding seat B5",
            "sql": "SELECT count(*) FROM seat_claims WHERE seat = 'B5'",
            "value": holders,
            "good": holders == 1 and sum(r["ok"] for r in rows) == 1,
        },
    }


def groups(db: Session, show: Show, ids: list[int]) -> dict:
    """Overlapping groups of three, all asked at once. Nobody may end up with two thirds of a group."""
    spans = [[f"{'C' if i % 2 else 'D'}{1 + (i // 2) % 8 + k}" for k in range(3)] for i in range(len(ids))]

    def job(uid, seats):
        def run(session):
            return bk.hold_seats(session, session.get(User, uid), show.id, seats)

        return run

    results = run_together([job(u, s) for u, s in zip(ids, spans, strict=True)])
    rows = [
        {**answer(f"Group {i + 1:02d}", o, t), "detail": ", ".join(spans[i])}
        for i, (o, t) in enumerate(results)
    ]
    won = sum(r["ok"] for r in rows)
    claimed = db.scalar(select(func.count()).where(SeatClaim.show_id == show.id))
    distinct = db.scalar(
        select(func.count(func.distinct(SeatClaim.seat))).where(SeatClaim.show_id == show.id)
    )
    return {
        "title": f"{len(ids)} groups of 3 ask for overlapping seats at once",
        "results": rows,
        "proof": {
            "label": f"Seats held: {won} groups x 3 should be {won * 3}, and none may repeat",
            "sql": "SELECT count(*), count(DISTINCT seat) FROM seat_claims",
            "value": f"{claimed} held, {distinct} different",
            "good": claimed == won * 3 and claimed == distinct,
        },
    }


def expiry(db: Session, show: Show, ids: list[int]) -> dict:
    first, second = ids[0], ids[1]
    lines = []
    with SessionLocal() as one, SessionLocal() as two:
        bk.hold_seats(one, one.get(User, first), show.id, ["A3"], seconds=3)
        lines.append({"who": "Visitor 01", "ok": True, "message": "Holds A3 for 3 seconds", "ms": 0})
        try:
            bk.hold_seats(two, two.get(User, second), show.id, ["A3"])
            lines.append({"who": "Visitor 02", "ok": True, "message": "Got A3", "ms": 0})
        except bk.SeatsTaken:
            lines.append(
                {"who": "Visitor 02", "ok": False, "message": "A3 is held, so it is refused", "ms": 0}
            )
        time.sleep(3.3)
        try:
            bk.hold_seats(two, two.get(User, second), show.id, ["A3"])
            lines.append(
                {
                    "who": "Visitor 02",
                    "ok": True,
                    "message": "3 seconds later A3 is free again: taken",
                    "ms": 0,
                }
            )
        except bk.SeatsTaken:
            lines.append({"who": "Visitor 02", "ok": False, "message": "Still refused", "ms": 0})
    owner = db.scalar(
        select(User.name)
        .join(Booking, Booking.user_id == User.id)
        .join(SeatClaim, SeatClaim.booking_id == Booking.id)
        .where(SeatClaim.show_id == show.id, SeatClaim.seat == "A3")
    )
    return {
        "title": "A hold runs out by itself, with no cleanup job",
        "results": lines,
        "proof": {
            "label": "Who holds A3 now",
            "sql": "SELECT owner FROM seat_claims WHERE seat = 'A3'",
            "value": owner,
            "good": owner == "Lab visitor 2",
        },
    }


def double_pay(db: Session, show: Show, ids: list[int]) -> dict:
    uid = ids[0]
    with SessionLocal() as session:
        booking = bk.hold_seats(session, session.get(User, uid), show.id, ["A1", "A2"])
        ref = booking.ref
    same = uuid.uuid4().hex

    def job(key):
        def run(session):
            result = bk.pay(session, session.get(User, uid), ref, key, decline=False)
            return result

        return run

    keys = [same] * 5 + [uuid.uuid4().hex for _ in range(5)]
    results = run_together([job(k) for k in keys])
    rows = []
    for i, (o, t) in enumerate(results):
        who = f"Tap {i + 1:02d} ({'same key' if i < 5 else 'new key'})"
        rows.append(answer(who, o, t, win="Paid"))
    payments = db.scalar(
        select(func.count())
        .select_from(Payment)
        .join(Booking, Booking.id == Payment.booking_id)
        .where(Payment.status == "paid", Booking.show_id == show.id)
    )
    tickets = db.scalar(select(func.count()).select_from(Ticket).where(Ticket.show_id == show.id))
    return {
        "title": "10 taps on Pay at once, 5 of them with the same request id",
        "results": rows,
        "proof": {
            "label": "Payments taken, and tickets made for 2 seats",
            "sql": (
                "SELECT (SELECT count(*) FROM payments WHERE status = 'paid' AND this show), "
                "(SELECT count(*) FROM tickets)"
            ),
            "value": f"{payments} payment, {tickets} tickets",
            "good": payments == 1 and tickets == 2,
        },
    }


SCENARIOS = {"same-seat": same_seat, "groups": groups, "expiry": expiry, "double-pay": double_pay}


@router.post("/race")
def race(body: RaceIn, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    take(db, f"lab:{user.id}", 30)
    show = lab_show(db)
    clean(db, show.id)
    ids = lab_users(db, body.people)
    if len(ids) < 2:
        raise HTTPException(503, "The lab visitors are not loaded")
    db.expire_all()
    out = SCENARIOS[body.scenario](db, show, ids)
    db.expire_all()
    clean(db, show.id)
    return out


@router.get("/ping")
def ping(db: Session = Depends(get_db)) -> dict:
    return {"ok": bool(db.execute(text("SELECT 1")).scalar())}
