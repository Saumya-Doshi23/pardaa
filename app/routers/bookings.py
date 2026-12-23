from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import booking as bk
from app import views
from app.db import get_db
from app.limits import take
from app.models import Booking, User
from app.schemas import HoldIn, PayIn
from app.security import current_user

router = APIRouter(prefix="/api", tags=["bookings"])


@router.post("/shows/{show_id}/hold", status_code=201)
def hold(
    show_id: int, body: HoldIn, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    """Keep these seats for a few minutes while the person pays."""
    take(db, f"hold:{user.id}", 80)
    return views.booking_out(db, bk.hold_seats(db, user, show_id, body.seats))


@router.get("/bookings")
def mine(user: User = Depends(current_user), db: Session = Depends(get_db)) -> list[dict]:
    rows = db.scalars(
        select(Booking)
        .where(Booking.user_id == user.id, Booking.status.in_(["paid", "cancelled", "pending"]))
        .order_by(Booking.created_at.desc())
        .limit(60)
    ).all()
    out = [views.booking_out(db, b) for b in rows]
    # A hold that ran out is not worth listing.
    return [b for b in out if b["status"] != "expired"]


@router.get("/bookings/{ref}")
def one(ref: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    return views.booking_out(db, bk.own_booking(db, user, ref))


@router.delete("/bookings/{ref}/hold", status_code=204)
def let_go(ref: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> Response:
    bk.release(db, user, ref)
    return Response(status_code=204)


@router.post("/bookings/{ref}/pay")
def pay(
    ref: str,
    body: PayIn,
    idempotency_key: str = Header("", alias="Idempotency-Key", max_length=64),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    if not idempotency_key:
        raise HTTPException(400, "Idempotency-Key header is required")
    take(db, f"pay:{user.id}", 60)
    result = bk.pay(db, user, ref, idempotency_key, body.outcome == "decline")
    return {"paid": result.paid, "reason": result.reason, "booking": views.booking_out(db, result.booking)}


@router.post("/bookings/{ref}/cancel")
def cancel(ref: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    return views.booking_out(db, bk.cancel_paid(db, user, ref))
