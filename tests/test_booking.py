import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

import httpx
from sqlalchemy import func, select

from app import booking as bk
from app import seed as seed_module
from app.db import SessionLocal
from app.models import Booking, Movie, Payment, Screen, SeatClaim, Show, Ticket, User
from tests.conftest import a_show


def together(jobs):
    gate = Barrier(len(jobs))

    def go(job):
        gate.wait(timeout=20)
        return job()

    with ThreadPoolExecutor(len(jobs)) as pool:
        return list(pool.map(go, jobs))


def count(model, *where) -> int:
    with SessionLocal() as db:
        return db.scalar(select(func.count()).select_from(model).where(*where))


def test_a_hold_shows_as_held_for_everyone_else(new_user):
    show = a_show()
    asha, ravi = new_user("Asha Mehta"), new_user("Ravi Nair")
    held = asha.hold(show, "C4", "C5")
    assert held.status_code == 201
    body = held.json()
    assert body["status"] == "pending" and body["amount"] == 2 * 19000 and 280 <= body["seconds_left"] <= 300
    mine = asha.get(f"/api/shows/{show}/seats").json()
    theirs = ravi.get(f"/api/shows/{show}/seats").json()
    assert mine["mine"] == ["C4", "C5"] and "C4" not in mine["held"]
    assert theirs["held"] == ["C4", "C5"] and theirs["mine"] == []
    # A visitor who has not logged in can look, too.
    assert httpx.get(f"{asha.base_url}/api/shows/{show}/seats").json()["held"] == ["C4", "C5"]


def test_twenty_people_tap_the_same_seat_and_exactly_one_gets_it(new_user, servers):
    show = a_show()
    people = [new_user(f"Visitor {i}", server=i % 2) for i in range(20)]
    results = together([lambda p=p: p.hold(show, "E8").status_code for p in people])
    assert sorted(results) == [201] + [409] * 19
    assert count(SeatClaim, SeatClaim.show_id == show, SeatClaim.seat == "E8") == 1


def test_overlapping_groups_get_all_their_seats_or_none_and_nothing_deadlocks(new_user):
    show = a_show()
    people = [new_user(f"Group {i}", server=i % 2) for i in range(12)]
    # Everybody wants three seats and the windows overlap; two people ask for them in opposite order.
    spans = [[f"D{1 + i % 7 + k}" for k in range(3)] for i in range(12)]
    spans = [s[::-1] if i % 2 else s for i, s in enumerate(spans)]
    results = together([lambda p=p, s=s: p.hold(show, *s) for p, s in zip(people, spans, strict=True)])
    assert all(r.status_code in (201, 409) for r in results), [r.text for r in results]
    won = sum(r.status_code == 201 for r in results)
    assert won >= 1
    with SessionLocal() as db:
        seats = db.scalars(select(SeatClaim.seat).where(SeatClaim.show_id == show)).all()
        per_booking = (
            db.execute(select(func.count()).select_from(SeatClaim).group_by(SeatClaim.booking_id))
            .scalars()
            .all()
        )
    assert len(seats) == len(set(seats)) == 3 * won
    assert set(per_booking) == {3}


def test_choosing_again_replaces_the_earlier_hold(new_user):
    show = a_show()
    asha, ravi = new_user(), new_user()
    first = asha.hold(show, "F3", "F4").json()
    second = asha.hold(show, "F4", "F5").json()
    assert first["ref"] != second["ref"]
    assert ravi.hold(show, "F3").status_code == 201  # the seat Asha gave up is free
    assert ravi.hold(show, "F4").status_code == 409  # the one she kept is not
    assert asha.get(f"/api/bookings/{first['ref']}").json()["status"] == "expired"


def test_a_hold_that_runs_out_can_be_taken_over_without_any_cleanup(new_user):
    show = a_show()
    asha, ravi = new_user("Asha"), new_user("Ravi")
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == asha.email))
        bk.hold_seats(db, user, show, ["G6"], seconds=1)
    assert ravi.hold(show, "G6").status_code == 409
    time.sleep(1.3)
    assert ravi.hold(show, "G6").status_code == 201
    assert count(SeatClaim, SeatClaim.show_id == show, SeatClaim.seat == "G6") == 1


def test_paying_for_an_expired_hold_is_refused_and_takes_no_money(new_user):
    show = a_show()
    asha = new_user()
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == asha.email))
        ref = bk.hold_seats(db, user, show, ["G1"], seconds=1).ref
    time.sleep(1.3)
    response = asha.pay(ref)
    assert response.status_code == 409 and "No money was taken" in response.json()["detail"]
    assert count(Payment) == 0 and count(Ticket) == 0


def test_hold_pay_and_get_tickets_with_codes(new_user):
    show = a_show()
    asha = new_user()
    booking = asha.book(show, "J7", "J8")
    assert booking["status"] == "paid" and booking["amount"] == 90000
    assert [s["seat"] for s in booking["seats"]] == ["J7", "J8"]
    assert all(s["code"].startswith("PRD1.") for s in booking["seats"])
    assert asha.get("/api/bookings").json()[0]["ref"] == booking["ref"]
    # Now the seats show as sold to others, and as paid-for to Asha.
    seats = asha.get(f"/api/shows/{show}/seats").json()
    assert seats["mine_paid"] == ["J7", "J8"] and seats["mine"] == []


def test_the_same_payment_request_twice_charges_once(new_user):
    asha = new_user()
    ref = asha.hold(a_show(), "K2").json()["ref"]
    key = uuid4().hex
    first, second = asha.pay(ref, key=key), asha.pay(ref, key=key)
    assert first.status_code == second.status_code == 200
    assert first.json()["paid"] and second.json()["paid"]
    assert count(Payment) == 1 and count(Ticket) == 1
    # A different request id for something already paid is refused.
    assert asha.pay(ref).status_code == 409


def test_ten_taps_on_pay_at_once_make_one_payment_and_two_tickets(new_user):
    asha = new_user()
    ref = asha.hold(a_show(), "K3", "K4").json()["ref"]
    same = uuid4().hex
    keys = [same] * 5 + [uuid4().hex for _ in range(5)]
    results = together([lambda k=k: asha.pay(ref, key=k).status_code for k in keys])
    assert set(results) <= {200, 409}
    assert count(Payment, Payment.status == "paid") == 1 and count(Ticket) == 2


def test_a_declined_payment_keeps_the_seats_so_the_person_can_retry(new_user):
    show = a_show()
    asha, ravi = new_user(), new_user()
    ref = asha.hold(show, "K9").json()["ref"]
    declined = asha.pay(ref, "decline")
    assert declined.status_code == 200 and declined.json()["paid"] is False
    assert declined.json()["booking"]["status"] == "pending"
    assert ravi.hold(show, "K9").status_code == 409
    assert asha.pay(ref).json()["paid"] is True


def test_limits_and_bad_seats(new_user):
    show = a_show()
    asha = new_user()
    assert asha.hold(show, *[f"A{n}" for n in range(1, 8)]).status_code == 422  # seven seats
    assert asha.hold(show, "Z1").status_code == 422  # no such row
    assert asha.hold(show, "A99").status_code == 422
    assert asha.hold(show, "a1").status_code == 422
    # At most three other shows can be held at once.
    for i in range(3):
        assert asha.hold(a_show(i + 1), "A1").status_code == 201
    assert asha.hold(a_show(), "A1").status_code == 409


def test_cancelling_frees_the_seats_and_refunds_in_full(new_user):
    show = a_show()
    asha, ravi = new_user(), new_user()
    booking = asha.book(show, "H5", "H6")
    assert ravi.hold(show, "H5").status_code == 409
    cancelled = asha.post(f"/api/bookings/{booking['ref']}/cancel")
    assert cancelled.status_code == 200
    body = cancelled.json()
    assert body["status"] == "cancelled" and body["refund"] == booking["amount"]
    assert ravi.hold(show, "H5", "H6").status_code == 201
    assert count(Ticket, Ticket.status == "valid") == 0
    assert asha.post(f"/api/bookings/{booking['ref']}/cancel").status_code == 409


def test_too_close_to_the_show_cancelling_is_refused(new_user):
    asha = new_user()
    with SessionLocal() as db:
        movie, screen = db.scalar(select(Movie)), db.scalar(select(Screen).where(Screen.name == "Compact"))
        soon = Show(
            movie_id=movie.id, screen_id=screen.id, starts_at=datetime.now(UTC) + timedelta(minutes=45)
        )
        db.add(soon)
        db.commit()
        show = soon.id
    booking = asha.book(show, "C3")
    refused = asha.post(f"/api/bookings/{booking['ref']}/cancel")
    assert refused.status_code == 409 and "2 hours" in refused.json()["detail"]


def test_nobody_can_touch_another_persons_booking(new_user):
    asha, ravi = new_user(), new_user()
    ref = asha.hold(a_show(), "B2").json()["ref"]
    assert ravi.get(f"/api/bookings/{ref}").status_code == 404
    assert ravi.pay(ref).status_code == 404
    assert ravi.delete(f"/api/bookings/{ref}/hold").status_code == 404
    assert asha.delete(f"/api/bookings/{ref}/hold").status_code == 204
    assert count(SeatClaim) == 0


def test_a_show_that_started_cannot_be_booked(new_user):
    asha = new_user()
    with SessionLocal() as db:
        movie, screen = db.scalar(select(Movie)), db.scalar(select(Screen).where(Screen.name == "Compact"))
        past = Show(
            movie_id=movie.id, screen_id=screen.id, starts_at=datetime.now(UTC) - timedelta(minutes=5)
        )
        db.add(past)
        db.commit()
        show = past.id
    assert asha.hold(show, "A1").status_code == 409
    assert count(Booking) == 0


# ------------------------------------------------------------------ the stadium


def test_every_stadium_seat_is_unique_valid_and_priced():
    from app import halls

    seats = halls.stadium_layout()["seats"]
    ids = [s["id"] for s in seats]
    assert len(ids) == len(set(ids)) > 2000
    assert all(halls.SEAT_RE.match(i) for i in ids)
    assert {s["tier"] for s in seats} == {"Premium", "Lower", "Upper"}
    assert all(s["price"] > 0 and s["dist"] > 0 for s in seats)
    assert any(s["best"] for s in seats)


def test_stadium_seats_cannot_be_double_booked_and_tickets_scan(new_user):
    from app import halls
    from app.models import Screen

    spec = {**seed_module.STADIUM, "name": "Stadium for tests", "kind": "stadium"}
    with SessionLocal() as db:
        screen = Screen(**spec)
        db.add(screen)
        db.flush()
        match = Show(
            movie_id=db.scalar(select(Movie.id)),
            screen_id=screen.id,
            starts_at=datetime.now(UTC) + timedelta(days=2),
        )
        db.add(match)
        db.commit()
        show = match.id
    asha, ravi = new_user(), new_user()
    first = asha.hold(show, "L04-C12", "L04-C13")
    assert first.status_code == 201, first.text
    taken = ravi.hold(show, "L04-C13", "U02-A1")
    assert taken.status_code == 409 and taken.json()["taken"] == ["L04-C13"]
    assert ravi.hold(show, "ZZ").status_code == 422
    booking = ravi.book(show, "L01-A6")
    assert booking["seats"][0]["seat"] == "L01-A6"
    assert halls.tier_name(Screen(**spec), "U02-A1") == "Upper"
    assert halls.tier_name(Screen(**spec), "L01-A6") == "Premium"
