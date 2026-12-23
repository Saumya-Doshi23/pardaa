import os
import socket
import subprocess
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

ROOT = Path(__file__).resolve().parent.parent
DB_URL = os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/pardaa_test")
ADMIN_PASSWORD = "admin-password-for-tests"
os.environ.update(
    PARDAA_CLASSIC="1",
    DATABASE_URL=DB_URL,
    DATABASE_URL_UNPOOLED="",
    JWT_SECRET="test-only-secret-that-is-long-enough-123",
    CRON_SECRET="cron-test-secret",
    ADMIN_PASSWORD=ADMIN_PASSWORD,
    DEMO_MODE="false",
    GATE_WINDOW_MINUTES="120",
)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="session")
def database():
    from sqlalchemy import create_engine, text

    engine = create_engine(DB_URL.replace("postgresql://", "postgresql+psycopg://", 1))
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
    engine.dispose()
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=ROOT, check=True)


def start_server(**env) -> tuple[subprocess.Popen, str]:
    port = free_port()
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port), "--log-level", "warning"],
        cwd=ROOT,
        env={**os.environ, **env},
    )
    base = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            httpx.get(f"{base}/api/health").raise_for_status()
            return process, base
        except httpx.HTTPError:
            time.sleep(0.1)
    process.kill()
    raise RuntimeError("Server did not start")


def stop(process: subprocess.Popen) -> None:
    process.terminate()
    process.wait(timeout=10)


@pytest.fixture(scope="session")
def servers(database):
    """Two separate processes, like two instances in production. The gate accepts any time."""
    running = [start_server(GATE_WINDOW_MINUTES="0"), start_server(GATE_WINDOW_MINUTES="0")]
    yield [base for _, base in running]
    for process, _ in running:
        stop(process)


@pytest.fixture(autouse=True)
def clean(database):
    from sqlalchemy import text

    from app.db import SessionLocal
    from app.seed import seed

    with SessionLocal() as db:
        db.execute(
            text(
                "TRUNCATE tickets, payments, seat_claims, bookings, shows, movies, screens, users, attempts "
                "RESTART IDENTITY CASCADE"
            )
        )
        db.commit()
    seed()


class Client(httpx.Client):
    def __init__(self, base: str, data: dict, email: str):
        super().__init__(
            base_url=base, headers={"Authorization": f"Bearer {data['access_token']}"}, timeout=60
        )
        self.email = email

    def hold(self, show: int, *seats: str):
        return self.post(f"/api/shows/{show}/hold", json={"seats": list(seats)})

    def pay(self, ref: str, outcome: str = "success", key: str | None = None):
        return self.post(
            f"/api/bookings/{ref}/pay",
            json={"outcome": outcome},
            headers={"Idempotency-Key": key or uuid4().hex},
        )

    def book(self, show: int, *seats: str) -> dict:
        """Hold and pay. Returns the paid booking."""
        held = self.hold(show, *seats)
        assert held.status_code == 201, held.text
        paid = self.pay(held.json()["ref"])
        assert paid.status_code == 200 and paid.json()["paid"], paid.text
        return paid.json()["booking"]


@pytest.fixture(scope="session")
def password_hash():
    from app.security import hash_password

    return hash_password("password123")


@pytest.fixture
def new_user(servers, password_hash):
    """Makes people straight in the database, so the sign-up rate limit does not get in the way."""

    def make(name: str = "Asha Mehta", server: int = 0, role: str = "user") -> Client:
        from app.db import SessionLocal
        from app.models import User
        from app.security import create_token

        email = f"{uuid4().hex}@example.com"
        with SessionLocal() as db:
            user = User(name=name, email=email, role=role, password_hash=password_hash)
            db.add(user)
            db.commit()
            token = create_token(user)
        return Client(servers[server], {"access_token": token}, email)

    return make


def login_as(servers, email: str, password: str) -> Client:
    data = httpx.post(f"{servers[0]}/api/auth/login", json={"email": email, "password": password}).json()
    return Client(servers[0], data, email)


@pytest.fixture
def admin(servers):
    return login_as(servers, "admin@pardaa.demo", ADMIN_PASSWORD)


@pytest.fixture
def usher(new_user):
    return new_user("Gate usher", role="usher")


def a_show(index: int = 0, screen: str = "Velvet") -> int:
    """The id of an upcoming show in a real hall, more than a day away."""
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Screen, Show

    with SessionLocal() as db:
        ids = db.scalars(
            select(Show.id)
            .join(Screen, Screen.id == Show.screen_id)
            .where(Screen.name == screen, Show.starts_at > datetime.now(UTC) + timedelta(hours=30))
            .order_by(Show.starts_at)
        ).all()
    return ids[index]
