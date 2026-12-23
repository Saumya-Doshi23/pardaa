from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    database_url_unpooled: str = ""
    # No default on purpose: a guessable secret would let anyone forge login tokens.
    jwt_secret: str = Field(min_length=32)
    token_minutes: int = 60 * 8
    # Show times and "today" are worked out in this timezone.
    cinema_timezone: str = "Asia/Kolkata"
    # How long chosen seats stay reserved while paying.
    hold_seconds: int = 300
    # Gate scanning is accepted from this long before the show until it ends. 0 turns the check off.
    gate_window_minutes: int = 120
    cron_secret: str = ""
    # Public showcase: one-click logins, made-up data, wiped every night.
    demo_mode: bool = False
    # Create the tables and starting data when the app starts (for hosts with no shell).
    auto_setup: bool = False

    @property
    def gate_window(self) -> int:
        # The public demo has shows tomorrow, so its gate would otherwise refuse every ticket.
        return 0 if self.demo_mode else self.gate_window_minutes

    @staticmethod
    def _plain(url: str) -> str:
        return url.replace("postgres://", "postgresql://", 1)

    @property
    def sqlalchemy_url(self) -> str:
        return self._plain(self.database_url).replace("postgresql://", "postgresql+psycopg://", 1)

    @property
    def direct_url(self) -> str:
        url = self._plain(self.database_url_unpooled or self.database_url)
        return url.replace("postgresql://", "postgresql+psycopg://", 1)


@lru_cache
def get_settings() -> Settings:
    return Settings()
