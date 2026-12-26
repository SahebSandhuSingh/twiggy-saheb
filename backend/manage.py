import argparse
import hashlib
import json
from collections import Counter

from .db import ROOT, cleanup, migrate, pool


def fixture(name, digest, count):
    raw = (ROOT / "data" / f"{name}.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError(f"Unexpected dataset checksum for {name}")
    rows = json.loads(raw)
    if len(rows) != count or len({r["id"] for r in rows}) != count:
        raise ValueError(f"Inconsistent {name} records")
    return rows


def seed(db):
    venues = fixture(
        "restaurants", "4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08", 120
    )
    dishes = fixture(
        "dishes", "c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23", 3000
    )
    counts = Counter(d["restaurant_id"] for d in dishes)
    if (
        len({r["city"] for r in venues}) != 6
        or sum(not r["is_open"] for r in venues) != 9
        or any(counts[r["id"]] != 25 for r in venues)
    ):
        raise ValueError("Invalid catalogue distribution")
    with db.cursor() as cur:
        cur.executemany(
            """INSERT INTO restaurants
            (id,name,city,cuisine,latitude,longitude,rating,open_hours,is_open,price_band)
            VALUES (%(id)s,%(name)s,%(city)s,%(cuisine)s,%(lat)s,%(lng)s,%(rating)s,
            %(open_hours)s,%(is_open)s,%(price_band)s) ON CONFLICT DO NOTHING""",
            venues,
        )
        cur.executemany(
            """INSERT INTO restaurant_copy(restaurant_id,description)
            VALUES (%(id)s,%(description)s) ON CONFLICT DO NOTHING""",
            venues,
        )
        cur.executemany(
            """INSERT INTO dishes
            (id,restaurant_id,name,veg_type,jain_friendly,spice_level,price_paise,prep_minutes,rating)
            VALUES (%(id)s,%(restaurant_id)s,%(name)s,%(veg_type)s,%(jain_friendly)s,
            %(spice_level)s,%(price)s*100,%(prep_minutes)s,%(rating)s) ON CONFLICT DO NOTHING""",
            dishes,
        )
        cur.executemany(
            """INSERT INTO dish_allergens(dish_id,allergen)
            VALUES (%s,%s) ON CONFLICT DO NOTHING""",
            [(d["id"], a) for d in dishes for a in d["allergens"]],
        )
    return db.execute("""SELECT (SELECT count(*) FROM restaurants) restaurants,
        (SELECT count(*) FROM dishes) dishes, (SELECT count(*) FROM dish_allergens) links""").fetchone()


if __name__ == "__main__":
    commands = {"migrate": migrate, "seed": seed, "cleanup": cleanup}
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=commands)
    command = parser.parse_args().command
    with pool, pool.connection() as connection:
        result = commands[command](connection)
    print(command, result if result is not None else "complete")
