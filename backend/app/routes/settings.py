"""App settings and server info (LAN address for the phone)."""
from __future__ import annotations

import socket
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlmodel import Session, func, select

from .. import config, tls
from ..db import DEFAULT_SETTINGS, get_session, get_settings, set_settings
from ..models import Comic

router = APIRouter(prefix="/api")


@router.get("/settings")
def read_settings(session: Session = Depends(get_session)) -> dict:
    return get_settings(session)


@router.put("/settings")
def write_settings(body: dict[str, Any], session: Session = Depends(get_session)) -> dict:
    unknown = set(body) - set(DEFAULT_SETTINGS)
    if unknown:
        raise HTTPException(400, f"Unknown settings: {', '.join(sorted(unknown))}")
    if body.get("default_direction", "ltr") not in ("ltr", "rtl"):
        raise HTTPException(400, "default_direction must be ltr or rtl")
    if body.get("theme", "dark") not in ("dark", "light", "system"):
        raise HTTPException(400, "theme must be dark, light or system")
    return set_settings(session, body)


@router.get("/ca.crt", include_in_schema=False)
def ca_certificate():
    """The certificate phones install once to trust this PC's https address."""
    p = tls.ca_certificate()
    if not p:
        raise HTTPException(404, "The secure address isn't set up. Start the app with start.bat.")
    return FileResponse(
        p,
        media_type="application/x-x509-ca-cert",
        filename="Gutter.crt",
        headers={"Cache-Control": "no-cache"},
    )


def lan_addresses() -> list[str]:
    ips: set[str] = set()
    try:  # the address used for the default route (no packets are sent)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ips.add(s.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith("127."))


@router.get("/server-info")
def server_info(request: Request, session: Session = Depends(get_session)) -> dict:
    count = session.exec(select(func.count()).select_from(Comic)).one()
    size = session.exec(select(func.coalesce(func.sum(Comic.file_size), 0))).one()
    ips = lan_addresses()
    has_tls = tls.ca_certificate() is not None
    return {
        "urls": [f"http://{ip}:{config.PORT}" for ip in ips],
        "https_urls": [f"https://{ip}:{config.HTTPS_PORT}" for ip in ips] if has_tls else [],
        "secure": request.url.scheme == "https",
        "ca_fingerprint": tls.ca_fingerprint() if has_tls else "",
        "ca_name": tls.ca_name() if has_tls else "",
        "comic_count": count,
        "library_bytes": size,
        "data_dir": str(config.DATA_DIR),
        "cbr_supported": config.find_7zip() is not None,
    }
