"""Render entry point. Native builds install packages and never touch the database."""

import os
from urllib.parse import urlsplit

import uvicorn


def configure():
    port = int(os.environ["PORT"])
    if not 1 <= port <= 65535:
        raise ValueError("Invalid PORT")
    site = urlsplit(os.environ["BETTER_AUTH_URL"])
    if (
        not site.hostname
        or site.username is not None
        or site.password is not None
        or site.path not in ("", "/")
        or site.query
        or site.fragment
        or (
            site.scheme != "https"
            and not (
                site.scheme == "http"
                and site.hostname in {"localhost", "127.0.0.1"}
                and not os.getenv("RENDER")
            )
        )
    ):
        raise ValueError("Set BETTER_AUTH_URL to the bare public HTTPS frontend origin")
    if len(os.environ["BETTER_AUTH_SECRET"]) < 32:
        raise ValueError("BETTER_AUTH_SECRET must have at least 32 characters")
    os.environ["TWIGGY_API_PORT"] = str(port)
    return port


def bootstrap():
    import psycopg
    from psycopg.rows import dict_row

    from .db import cleanup, migrate
    from .manage import seed

    # Keep the schema lock through seeding so overlapping deploys see a complete catalogue.
    with psycopg.connect(
        os.environ["DATABASE_URL"], row_factory=dict_row, prepare_threshold=None
    ) as db:
        migrate(db)
        counts = seed(db)
        cleanup(db)
        print("Catalogue ready", counts, flush=True)


def main():
    port = configure()
    bootstrap()
    uvicorn.run(
        "backend.app:app",
        host="0.0.0.0" if os.getenv("RENDER") else "127.0.0.1",
        port=port,
        proxy_headers=False,
        access_log=False,
    )


if __name__ == "__main__":
    main()
