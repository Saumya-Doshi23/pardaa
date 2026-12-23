"""Where every seat sits in a hall, and what the picture looks like from it.

The browser draws the 3D hall from these numbers, and the server uses the same
numbers for prices and for the "view from this seat" notes, so they cannot disagree.
All distances are in metres.
"""

import math
import re
import string
from functools import lru_cache

from app.models import Screen

SEAT_PITCH = 0.66  # centre to centre, along a row
AISLE_WIDTH = 1.1
EYE_HEIGHT = 1.12  # above the floor, sitting down
# "C7" in a cinema hall, "L04-C12" in the stadium (block L04, row C, seat 12).
SEAT_RE = re.compile(r"^[A-Z][0-9]{1,2}(-[A-Z][0-9]{1,2})?$")

DEFAULT_TIERS = [
    {"name": "Front", "from_row": 0, "to_row": 2, "price": 19000, "pitch": 1.0, "rake": 0.22},
    {"name": "Prime", "from_row": 3, "to_row": 7, "price": 29000, "pitch": 1.15, "rake": 0.26},
    {"name": "Recliner", "from_row": 8, "to_row": 11, "price": 45000, "pitch": 1.5, "rake": 0.3},
]

STANDARD = {"rows": 12, "seats_per_row": 16, "aisle_after": 8, "width_m": 12.0, "first_row_m": 7.2}
COMPACT = {"rows": 9, "seats_per_row": 12, "aisle_after": 6, "width_m": 9.0, "first_row_m": 5.6}
COMPACT_TIERS = [
    {"name": "Front", "from_row": 0, "to_row": 1, "price": 16000, "pitch": 0.95, "rake": 0.22},
    {"name": "Prime", "from_row": 2, "to_row": 5, "price": 24000, "pitch": 1.1, "rake": 0.26},
    {"name": "Recliner", "from_row": 6, "to_row": 8, "price": 38000, "pitch": 1.45, "rake": 0.3},
]


def tier_of(screen: Screen, row: int) -> dict:
    for tier in screen.tiers:
        if tier["from_row"] <= row <= tier["to_row"]:
            return tier
    return screen.tiers[-1]


def seat_x(screen: Screen, number: int) -> float:
    """Sideways position of seat `number` (1-based). Zero is the middle of the hall."""
    x = (number - (screen.seats_per_row + 1) / 2) * SEAT_PITCH
    if screen.aisle_after:
        x += AISLE_WIDTH / 2 if number > screen.aisle_after else -AISLE_WIDTH / 2
    return x


def picture_angle(screen: Screen, x: float, z: float) -> float:
    """How wide the picture looks from here, in degrees."""
    half = screen.width_m / 2
    return math.degrees(math.atan2(half - x, z) - math.atan2(-half - x, z))


def view_note(angle: float, x: float, screen: Screen) -> tuple[str, bool]:
    """A plain sentence about the view, and whether this is one of the best seats."""
    side = abs(x) > screen.width_m * 0.42
    if angle >= 62:
        text, best = "Very close. You will be looking up and sweeping your eyes across the picture.", False
    elif angle >= 46:
        text, best = "Close and immersive.", False
    elif angle >= 32:
        text, best = "The sweet spot. The whole picture is comfortable to take in.", not side
    elif angle >= 26:
        text, best = "A little far back. Comfortable, with a smaller picture.", False
    else:
        text, best = "Far from the picture.", False
    if side:
        text += " You are off to the side, so the picture is angled."
    return text, best


def layout(screen: Screen) -> dict:
    """Every seat, with its position, price and view."""
    if screen.kind == "stadium":
        return stadium_layout()
    seats, rows = [], []
    z, y = screen.first_row_m, 0.0
    previous = None
    for r in range(screen.rows):
        tier = tier_of(screen, r)
        if previous is not None:
            z += tier["pitch"]
            y += tier["rake"]
        previous = tier
        letter = string.ascii_uppercase[r]
        rows.append({"row": letter, "z": round(z, 2), "y": round(y, 2), "tier": tier["name"]})
        for n in range(1, screen.seats_per_row + 1):
            x = seat_x(screen, n)
            angle = picture_angle(screen, x, z)
            note, best = view_note(angle, x, screen)
            seats.append(
                {
                    "id": f"{letter}{n}",
                    "row": letter,
                    "number": n,
                    "x": round(x, 2),
                    "z": round(z, 2),
                    "y": round(y, 2),
                    "tier": tier["name"],
                    "price": tier["price"],
                    "angle": round(angle),
                    "note": note,
                    "best": best,
                }
            )
    return {
        "name": screen.name,
        "rows": rows,
        "seats": seats,
        "seats_per_row": screen.seats_per_row,
        "aisle_after": screen.aisle_after,
        "width_m": screen.width_m,
        "eye_height": EYE_HEIGHT,
        "tiers": [{"name": t["name"], "price": t["price"]} for t in screen.tiers],
    }


def seat_prices(screen: Screen) -> dict[str, int]:
    """Seat id -> price in paise for every real seat in the hall."""
    return {s["id"]: s["price"] for s in layout(screen)["seats"]}


# ---------------------------------------------------------------------------------------------
# The stadium: a cricket match at the Narendra Modi Stadium, Ahmedabad.
# This is a scaled model for the demo (about two thousand seats, not 132,000), but the shape is the
# real one: a round bowl with two tiers of stands facing a central pitch. The stand names are the real
# ones; where each sits on the ring is approximate.

STADIUM_NAME = "Narendra Modi Stadium"
STADIUM_TIERS = [
    {"name": "Premium", "price": 600000},
    {"name": "Lower", "price": 250000},
    {"name": "Upper", "price": 120000},
]
# The pitch is the thing every seat looks at. Width and depth are the pitch strip: 20.12 m by 3.05 m.
STAGE = {"x": 0.0, "z": 0.0, "width": 3.05, "depth": 20.12, "height": 0.0, "wall_w": 26.0, "wall_h": 10.0}
BOWL = {"ax": 62.0, "az": 70.0}  # inner edge of the stands, half-width and half-length in metres
BLOCKS_PER_TIER = 16
SEATS_PER_BLOCK_ROW = 13
STAND_ROWS = 5
BLOCK_SPAN = 360.0  # a closed ring
SEAT_SCALE = 1.7  # stadium seats are drawn larger so the bowl reads from above

# The main pavilion is on the south side (negative z). Angles are the middle of a block, in degrees,
# measured from the north (positive z) round through the east.
_STANDS = {
    180.0: "Presidents Gallery",
    157.5: "Club Pavilion",
    202.5: "Club Pavilion",
    135.0: "Adani Pavilion",
    225.0: "Adani Pavilion",
    112.5: "East Stand",
    90.0: "East Stand",
    67.5: "East Stand",
    45.0: "GMDC Pavilion",
    315.0: "GMDC Pavilion",
    22.5: "North Stand",
    0.0: "North Stand",
    337.5: "North Stand",
    247.5: "West Pavilion",
    270.0: "West Pavilion",
    292.5: "West Pavilion",
}
_PREMIUM_STANDS = {"Presidents Gallery", "Club Pavilion"}


def _match_note(dist: float, off_axis: float, tier: str) -> tuple[str, bool]:
    if tier == "Premium":
        text, best = "Main pavilion, close to the action, with the best sightline to the pitch.", True
    elif dist < 62:
        text, best = "Close to the boundary, so you see every shot and the fielders up close.", off_axis < 40
    elif dist < 82:
        text, best = "A good, full view of the ground and the whole field.", False
    else:
        text, best = "High up, so you see the whole field and the crowd.", False
    if off_axis < 28:
        text += " You look straight down the pitch."
    elif off_axis > 62:
        text += " You are square of the wicket, so you watch shots side-on."
    return text, best


@lru_cache(maxsize=1)
def stadium_layout() -> dict:
    seats, blocks = [], []

    def add(
        block: str, stand: str, tier: str, row_key: str, number: int,
        x: float, y: float, z: float, row_index: int,
    ):
        price = next(t["price"] for t in STADIUM_TIERS if t["name"] == tier)
        dx, dz = -x, -z
        dist = math.hypot(dx, dz)
        off_axis = math.degrees(math.atan2(abs(x), max(abs(z), 0.1)))  # 0 = straight down the pitch
        note, best = _match_note(dist, off_axis, tier)
        seats.append(
            {
                "id": f"{block}-{row_key}{number}",
                "block": block,
                "stand": stand,
                "row": f"{block}-{row_key}",
                "number": number,
                "x": round(x, 2),
                "y": round(y, 2),
                "z": round(z, 2),
                "yaw": round(math.atan2(-dx, -dz), 3),
                "tier": tier,
                "price": price,
                "angle": round(math.degrees(2 * math.atan2(STAGE["depth"] / 2, dist))),
                "dist": round(dist),
                "note": note,
                "best": best,
                "row_index": row_index,
            }
        )

    step = BLOCK_SPAN / BLOCKS_PER_TIER
    rings = (("Lower", "L", 3.0, 2.0, 0.85), ("Upper", "U", 15.0, 11.0, 1.1))
    for tier_name_, prefix, base_d, y0, rake in rings:
        for k in range(BLOCKS_PER_TIER):
            centre = (180.0 + k * step) % 360.0
            stand = _STANDS[centre]
            tier = "Premium" if tier_name_ == "Lower" and stand in _PREMIUM_STANDS else tier_name_
            block = f"{prefix}{k + 1:02d}"
            theta0 = centre - step / 2 + 1.1
            theta1 = centre + step / 2 - 1.1
            mid = math.radians(centre)
            ax_mid = BOWL["ax"] + base_d + 2 * 1.5
            az_mid = BOWL["az"] + base_d + 2 * 1.5
            blocks.append(
                {
                    "id": block,
                    "stand": stand,
                    "tier": tier,
                    "x": round(ax_mid * math.sin(mid), 2),
                    "z": round(az_mid * math.cos(mid), 2),
                    "y": round(y0 + 5 * rake, 2),
                    "theta0": round(theta0, 2),
                    "theta1": round(theta1, 2),
                }
            )
            for r in range(STAND_ROWS):
                letter = string.ascii_uppercase[r]
                ax = BOWL["ax"] + base_d + r * 1.5
                az = BOWL["az"] + base_d + r * 1.5
                y = y0 + r * rake
                for n in range(1, SEATS_PER_BLOCK_ROW + 1):
                    theta = math.radians(theta0 + (n - 0.5) / SEATS_PER_BLOCK_ROW * (theta1 - theta0))
                    add(block, stand, tier, letter, n, ax * math.sin(theta), y, az * math.cos(theta), r)
    return {
        "kind": "stadium",
        "name": STADIUM_NAME,
        "seats": seats,
        "blocks": blocks,
        "stage": STAGE,
        "bowl": {**BOWL, "base_lower": 3.0, "base_upper": 15.0, "rows": STAND_ROWS, "span": BLOCK_SPAN},
        "seat_scale": SEAT_SCALE,
        "eye_height": EYE_HEIGHT,
        "tiers": STADIUM_TIERS,
        "rows": [],
    }


@lru_cache(maxsize=1)
def _stadium_tiers() -> dict[str, str]:
    return {s["id"]: s["tier"] for s in stadium_layout()["seats"]}


def tier_name(screen: Screen, seat: str) -> str:
    """The tier a seat belongs to, for both kinds of venue."""
    if screen.kind == "stadium":
        return _stadium_tiers()[seat]
    return tier_of(screen, ord(seat[0]) - 65)["name"]


def seat_count(screen: Screen) -> int:
    if screen.kind == "stadium":
        return len(stadium_layout()["seats"])
    return screen.rows * screen.seats_per_row


def rows_of_seats(screen: Screen) -> list[list[str]]:
    """Seat ids grouped by row, each row in order, for filling the venue with believable groups."""
    rows: dict[str, list[str]] = {}
    for s in layout(screen)["seats"]:
        rows.setdefault(s["row"], []).append(s["id"])
    return list(rows.values())
