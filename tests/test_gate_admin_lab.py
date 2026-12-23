import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier

import httpx
from sqlalchemy import func, select

from app import booking as bk
from app.db import SessionLocal
from app.models import Ticket, User
from tests.conftest import a_show


def scan(client, code, show):
    return client.post("/api/gate/scan", json={"code": code, "show_id": show})


def test_a_ticket_opens_the_gate_once_and_the_second_scan_says_when(new_user, usher):
    show = a_show()
    booking = new_user().book(show, "J1")
    code = booking["seats"][0]["code"]
    first = scan(usher, code, show).json()
    assert first["result"] == "ok" and first["seat"] == "J1" and first["movie"]
    second = scan(usher, code, show).json()
    assert second["result"] == "used" and second["used_at"]


def test_ten_phones_scan_the_same_ticket_at_once_and_one_wins(new_user, usher):
    show = a_show()
    code = new_user().book(show, "J2")["seats"][0]["code"]
    gate = Barrier(10)

    def go(_):
        gate.wait(timeout=20)
        return scan(usher, code, show).json()["result"]

    with ThreadPoolExecutor(10) as pool:
        results = list(pool.map(go, range(10)))
    assert sorted(results) == ["ok"] + ["used"] * 9


def test_made_up_and_tampered_codes_are_fake(new_user, usher):
    show = a_show()
    code = new_user().book(show, "J3")["seats"][0]["code"]
    prefix, ticket_id, show_id, seat, signature = code.split(".")
    for forged in [
        f"{prefix}.{ticket_id}.{show_id}.J4.{signature}",  # a better seat, same signature
        f"{prefix}.{int(ticket_id) + 1}.{show_id}.{seat}.{signature}",
        f"{prefix}.{ticket_id}.{show_id}.{seat}.aaaaaaaaaaaaaaaa",
        "hello",
        "",
        "PRD1.1.1.A1.x",
        "PRD1....",
    ]:
        assert scan(usher, forged, show).json()["result"] == "fake", forged


def test_wrong_show_cancelled_ticket_and_early_gate(new_user, usher):
    asha = new_user()
    show, other = a_show(), a_show(1)
    booking = asha.book(show, "J4")
    code = booking["seats"][0]["code"]
    assert scan(usher, code, other).json()["result"] == "wrong_show"
    asha.post(f"/api/bookings/{booking['ref']}/cancel")
    assert scan(usher, code, show).json()["result"] == "void"
    # The test servers accept any time. A server with the real window turns an early guest away.
    code2 = asha.book(show, "J5")["seats"][0]["code"]
    with SessionLocal() as db:
        guard = db.scalar(select(User).where(User.role == "usher"))
        assert bk.check_in(db, guard, code2, show)["result"] == "early"


def test_only_staff_can_use_the_gate(new_user, usher):
    show = a_show()
    code = new_user().book(show, "J6")["seats"][0]["code"]
    assert scan(new_user(), code, show).status_code == 403
    assert (
        httpx.post(f"{usher.base_url}/api/gate/scan", json={"code": code, "show_id": show}).status_code == 401
    )
    assert usher.get("/api/gate/shows").status_code == 200
    assert new_user().get("/api/gate/shows").status_code == 403


def test_a_scanned_ticket_cannot_be_cancelled(new_user, usher):
    asha, show = new_user(), a_show()
    booking = asha.book(show, "L1")
    scan(usher, booking["seats"][0]["code"], show)
    refused = asha.post(f"/api/bookings/{booking['ref']}/cancel")
    assert refused.status_code == 409 and "scanned" in refused.json()["detail"]


def test_admin_pages_are_for_admins(new_user, admin):
    assert new_user().get("/api/admin/stats").status_code == 403
    assert new_user("Ush", role="usher").get("/api/admin/stats").status_code == 403
    assert admin.get("/api/admin/stats").status_code == 200


def test_stats_count_real_bookings_and_leave_the_lab_out(new_user, admin):
    new_user().book(a_show(), "B1", "B2")
    cancelled = new_user().book(a_show(1), "B1")
    stats = admin.get("/api/admin/stats").json()
    assert stats["revenue"] == 2 * 19000 + 19000 and stats["tickets"] == 3
    new_user("Ravi").post(f"/api/bookings/{cancelled['ref']}/cancel")  # not his booking: nothing happens
    race = admin.post("/api/lab/race", json={"scenario": "same-seat", "people": 8}).json()
    assert race["proof"]["good"]
    assert admin.get("/api/admin/stats").json()["revenue"] == 3 * 19000


def test_admin_adds_a_show_and_halls_do_not_overlap(admin):
    movie = admin.post(
        "/api/admin/movies",
        json={
            "title": "Test Film",
            "year": 2024,
            "runtime_min": 20,
            "genre": "Drama",
            "blurb": "A film made for a test.",
        },
    )
    assert movie.status_code == 201
    screens = admin.get("/api/admin/screens").json()
    assert "Lab Hall" not in [s["name"] for s in screens]
    start = (datetime.now(UTC) + timedelta(days=20)).replace(microsecond=0)
    body = {"movie_id": movie.json()["id"], "screen_id": screens[0]["id"], "starts_at": start.isoformat()}
    assert admin.post("/api/admin/shows", json=body).status_code == 201
    clash = {**body, "starts_at": (start + timedelta(minutes=30)).isoformat()}
    assert admin.post("/api/admin/shows", json=clash).status_code == 409
    after = {**body, "starts_at": (start + timedelta(minutes=45)).isoformat()}
    assert admin.post("/api/admin/shows", json=after).status_code == 201
    past = {**body, "starts_at": (datetime.now(UTC) - timedelta(hours=1)).isoformat()}
    assert admin.post("/api/admin/shows", json=past).status_code == 422
    assert (
        admin.post("/api/admin/shows", json={**body, "starts_at": "2030-01-01T10:00:00"}).status_code == 422
    )


def test_cancelling_a_show_refunds_everyone_and_blocks_new_bookings(new_user, admin):
    show = a_show()
    asha, ravi = new_user(), new_user()
    paid = asha.book(show, "D4")
    pending = ravi.hold(show, "D5").json()
    result = admin.post(f"/api/admin/shows/{show}/cancel")
    assert result.json() == {"refunded_bookings": 1}
    assert asha.get(f"/api/bookings/{paid['ref']}").json()["refund"] == paid["amount"]
    assert ravi.get(f"/api/bookings/{pending['ref']}").json()["status"] == "expired"
    assert ravi.hold(show, "D5").status_code == 409
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(Ticket).where(Ticket.status == "valid")) == 0


def test_every_break_it_scenario_proves_itself(new_user):
    visitor = new_user()
    for scenario in ["same-seat", "groups", "double-pay", "expiry"]:
        started = time.time()
        race = visitor.post("/api/lab/race", json={"scenario": scenario, "people": 12})
        assert race.status_code == 200, race.text
        body = race.json()
        assert body["proof"]["good"], (scenario, body)
        assert time.time() - started < 30
    assert new_user().get("/api/lab/ping").status_code == 200
    assert httpx.post(f"{visitor.base_url}/api/lab/race", json={"scenario": "groups"}).status_code == 401


def test_sign_up_log_in_and_the_rate_limit(servers):
    base = servers[0]
    body = {"name": "New Person", "email": "new@example.com", "password": "password123"}
    assert httpx.post(f"{base}/api/auth/register", json=body).status_code == 201
    assert httpx.post(f"{base}/api/auth/register", json=body).status_code == 409
    ok = httpx.post(f"{base}/api/auth/login", json={"email": body["email"], "password": body["password"]})
    assert ok.status_code == 200 and ok.json()["role"] == "user"
    bad = [
        httpx.post(
            f"{base}/api/auth/login", json={"email": body["email"], "password": "nope-nope"}
        ).status_code
        for _ in range(7)
    ]
    assert bad[:5] == [401] * 5 and bad[5] == 429
    assert httpx.post(f"{base}/api/auth/demo", json={"who": "asha"}).status_code == 404  # not in demo mode
    assert httpx.post(f"{base}/api/auth/register", json={**body, "password": "short"}).status_code == 422


def test_odd_input_is_a_clean_error_not_a_crash(new_user):
    asha = new_user()
    show = a_show()
    for bad in [
        {"seats": []},
        {"seats": ["A1"] * 25},
        {"seats": [1]},
        {"seats": ["A1\x00"]},
        {"seats": None},
        {},
    ]:
        assert asha.post(f"/api/shows/{show}/hold", json=bad).status_code == 422
    assert asha.post("/api/shows/999999/hold", json={"seats": ["A1"]}).status_code == 404
    assert asha.get("/api/shows/abc").status_code == 422
    assert asha.pay("PRD-NOPE00").status_code == 404
    assert (
        asha.post("/api/bookings/PRD-NOPE00/pay", json={}).status_code == 400
    )  # needs the request id header
    assert httpx.get(f"{asha.base_url}/api/movies/9999").status_code == 404
