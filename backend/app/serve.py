"""Run the app on http (port 8000) and https (port 8443) in one process.

    python -m app.serve

Phones use the https address: browsers only let a web app work offline on a
secure address. The http address keeps working as before. Both serve the same
app; only the first runs startup (database, bubble worker).
"""
from __future__ import annotations

import asyncio
import logging

import uvicorn

from . import config
from .routes.settings import lan_addresses
from .tls import ensure_certificates

log = logging.getLogger("app.serve")


async def main() -> None:
    config.ensure_dirs()
    servers = [uvicorn.Server(uvicorn.Config("app.main:app", host="0.0.0.0", port=config.PORT, log_level="info"))]
    try:
        cert, key = ensure_certificates(lan_addresses())
        servers.append(
            uvicorn.Server(
                uvicorn.Config(
                    "app.main:app",
                    host="0.0.0.0",
                    port=config.HTTPS_PORT,
                    ssl_certfile=str(cert),
                    ssl_keyfile=str(key),
                    lifespan="off",  # startup already runs on the http server
                    log_level="warning",
                )
            )
        )
    except Exception:  # https is extra: never let it stop the app
        log.exception("Could not start the https address; offline reading on phones won't be available")
    tasks = [asyncio.create_task(s.serve()) for s in servers]
    # when one stops (Ctrl+C, or a port already in use), stop the other too
    await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    for s in servers:
        s.should_exit = True
    await asyncio.gather(*tasks, return_exceptions=True)


if __name__ == "__main__":
    asyncio.run(main())
