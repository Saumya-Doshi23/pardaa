"""First start on a fresh database: create the tables and load the starting data.

Serverless hosts have no shell to run `alembic upgrade head` in, so with AUTO_SETUP=true
the app does it once when an instance starts. A lock makes parallel starts take turns.
"""

from pathlib import Path

from alembic.config import Config
from sqlalchemy import create_engine, text

from alembic import command
from app import demo, seed
from app.config import get_settings
from app.db import SessionLocal

ROOT = Path(__file__).resolve().parent.parent
LOCK = 727_001


def run() -> None:
    settings = get_settings()
    engine = create_engine(settings.direct_url)
    with engine.connect() as lock:
        lock.execute(text("SELECT pg_advisory_lock(:key)"), {"key": LOCK})
        try:
            config = Config(str(ROOT / "alembic.ini"))
            config.set_main_option("script_location", str(ROOT / "alembic"))
            command.upgrade(config, "head")
            with SessionLocal() as db:
                if settings.demo_mode and not demo.reset_if_empty(db):
                    seed.ensure_shows(db)
                    db.commit()
            if not settings.demo_mode:
                seed.seed()
        finally:
            lock.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": LOCK})
    engine.dispose()
