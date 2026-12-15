"""A private certificate authority for the home network.

Phones only let a web app save itself (and comics) for offline use on a secure
https address. There is no public certificate for a PC's home-network address,
so this makes one:

* a small certificate authority, created once ("Gutter on <PC>"); each
  phone installs and trusts its certificate (ca.crt) one time;
* a server certificate for this PC's current addresses, signed by it, made
  again whenever the PC's address changes or it gets close to expiry. Phones
  keep trusting it without doing anything, because the authority stays the same.

The authority's private key never leaves data/tls on this PC.
"""
from __future__ import annotations

import datetime as dt
import ipaddress
import json
import logging
import socket
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

from . import config

log = logging.getLogger(__name__)

CA_KEY = "ca.key"
CA_CRT = "ca.crt"
SERVER_KEY = "server.key"
SERVER_CRT = "server.crt"
SERVER_INFO = "server.json"

CA_DAYS = 3650
# Apple refuses server certificates valid for longer than this.
SERVER_DAYS = 397
RENEW_BEFORE = dt.timedelta(days=30)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _write_key(path: Path, key: ec.EllipticCurvePrivateKey) -> None:
    path.write_bytes(
        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    )


def _load_key(path: Path) -> ec.EllipticCurvePrivateKey:
    key = serialization.load_pem_private_key(path.read_bytes(), password=None)
    assert isinstance(key, ec.EllipticCurvePrivateKey)
    return key


def _ensure_ca(d: Path) -> tuple[ec.EllipticCurvePrivateKey, x509.Certificate]:
    key_path, crt_path = d / CA_KEY, d / CA_CRT
    if key_path.exists() and crt_path.exists():
        crt = x509.load_pem_x509_certificate(crt_path.read_bytes())
        if crt.not_valid_after_utc - _now() > RENEW_BEFORE:
            return _load_key(key_path), crt
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, f"Gutter on {socket.gethostname()}"[:64]),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Gutter (home network)"),
        ]
    )
    crt = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(_now() - dt.timedelta(days=1))
        .not_valid_after(_now() + dt.timedelta(days=CA_DAYS))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True, key_cert_sign=True, crl_sign=True, content_commitment=False,
                key_encipherment=False, data_encipherment=False, key_agreement=False,
                encipher_only=False, decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        .sign(key, hashes.SHA256())
    )
    _write_key(key_path, key)
    crt_path.write_bytes(crt.public_bytes(serialization.Encoding.PEM))
    (d / SERVER_INFO).unlink(missing_ok=True)  # new authority: make a new server certificate too
    log.info("Created a new certificate authority for phones (%s)", crt_path)
    return key, crt


def _names(lan_ips: list[str]) -> dict[str, list[str]]:
    host = socket.gethostname()
    dns = sorted({"localhost", host, f"{host}.local"})
    ips = sorted({"127.0.0.1", *lan_ips})
    return {"dns": dns, "ips": ips}


def ensure_certificates(lan_ips: list[str]) -> tuple[Path, Path]:
    """Return (cert file, key file) for the https server, making them if needed."""
    d = config.TLS_DIR
    d.mkdir(parents=True, exist_ok=True)
    ca_key, ca_crt = _ensure_ca(d)
    names = _names(lan_ips)
    crt_path, key_path, info_path = d / SERVER_CRT, d / SERVER_KEY, d / SERVER_INFO
    try:
        info = json.loads(info_path.read_text())
        fresh = (
            info.get("names") == names
            and crt_path.exists()
            and key_path.exists()
            and x509.load_pem_x509_certificate(crt_path.read_bytes()).not_valid_after_utc - _now() > RENEW_BEFORE
        )
    except (OSError, ValueError):
        fresh = False
    if fresh:
        return crt_path, key_path

    key = ec.generate_private_key(ec.SECP256R1())
    san = [x509.DNSName(n) for n in names["dns"]] + [x509.IPAddress(ipaddress.ip_address(i)) for i in names["ips"]]
    crt = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"Gutter ({socket.gethostname()})"[:64])]))
        .issuer_name(ca_crt.subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(_now() - dt.timedelta(days=1))
        .not_valid_after(_now() + dt.timedelta(days=SERVER_DAYS))
        .add_extension(x509.SubjectAlternativeName(san), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True, key_cert_sign=False, crl_sign=False, content_commitment=False,
                key_encipherment=False, data_encipherment=False, key_agreement=False,
                encipher_only=False, decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        .add_extension(
            x509.AuthorityKeyIdentifier.from_issuer_subject_key_identifier(
                ca_crt.extensions.get_extension_for_class(x509.SubjectKeyIdentifier).value
            ),
            critical=False,
        )
        .sign(ca_key, hashes.SHA256())
    )
    _write_key(key_path, key)
    # the chain (server + authority) so phones can build the path
    crt_path.write_bytes(crt.public_bytes(serialization.Encoding.PEM) + ca_crt.public_bytes(serialization.Encoding.PEM))
    info_path.write_text(json.dumps({"names": names}))
    log.info("Made an https certificate for %s", ", ".join(names["dns"] + names["ips"]))
    return crt_path, key_path


def ca_certificate() -> Path | None:
    p = config.TLS_DIR / CA_CRT
    return p if p.exists() else None


def ca_name() -> str:
    """The name phones show for the certificate (e.g. in iOS Certificate Trust Settings)."""
    p = ca_certificate()
    if not p:
        return ""
    crt = x509.load_pem_x509_certificate(p.read_bytes())
    names = crt.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    return str(names[0].value) if names else ""


def ca_fingerprint() -> str:
    p = ca_certificate()
    if not p:
        return ""
    crt = x509.load_pem_x509_certificate(p.read_bytes())
    return crt.fingerprint(hashes.SHA256()).hex(":").upper()
