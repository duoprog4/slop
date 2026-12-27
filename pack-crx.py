#!/usr/bin/env python3
"""
Self-contained CRX3 packer + updates.xml generator for Chromium/Helium extensions.
Uses only Python stdlib + openssl (no browser binary required).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

EXCLUDE_DIRS = {"_metadata", "dist", ".git", ".github", "__pycache__", "node_modules"}
EXCLUDE_EXTS = {".ps1", ".py", ".crx", ".pem", ".zip", ".tmp"}
EXCLUDE_FILES = {"README.md", "updates.xml", ".gitignore", "pack-crx.py", "release.ps1"}


def varint(n: int) -> bytes:
    if n < 0:
        raise ValueError("varint requires non-negative integer")
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            break
    return bytes(out)


def pb_bytes(field_number: int, data: bytes) -> bytes:
    tag = (field_number << 3) | 2  # length-delimited
    return varint(tag) + varint(len(data)) + data


def run_openssl(args: list[str], stdin_bytes: bytes | None = None) -> bytes:
    proc = subprocess.run(
        ["openssl", *args],
        input=stdin_bytes,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"openssl {' '.join(args)} failed (exit {proc.returncode}): "
            f"{proc.stderr.decode('utf-8', errors='replace').strip()}"
        )
    return proc.stdout


def ensure_key(key_path: Path) -> None:
    if key_path.exists():
        return
    key_path.parent.mkdir(parents=True, exist_ok=True)
    run_openssl(["genrsa", "-out", str(key_path), "2048"])
    print(f"Generated new RSA-2048 signing key: {key_path}")


def get_public_key_der(key_path: Path) -> bytes:
    return run_openssl(["rsa", "-in", str(key_path), "-pubout", "-outform", "DER"])


def compute_extension_id(pubkey_der: bytes) -> tuple[bytes, str]:
    digest16 = hashlib.sha256(pubkey_der).digest()[:16]
    ext_id = "".join(chr(ord("a") + (b >> 4)) + chr(ord("a") + (b & 0x0F)) for b in digest16)
    return digest16, ext_id


def sign_sha256(key_path: Path, data: bytes) -> bytes:
    with tempfile.NamedTemporaryFile(delete=False) as tmp:
        tmp.write(data)
        tmp_path = Path(tmp.name)
    try:
        return run_openssl(["dgst", "-sha256", "-sign", str(key_path), str(tmp_path)])
    finally:
        tmp_path.unlink(missing_ok=True)


def verify_sha256(pubkey_der: bytes, data: bytes, signature: bytes) -> None:
    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        pub_path = td_path / "pub.der"
        data_path = td_path / "data.bin"
        sig_path = td_path / "sig.bin"
        pub_path.write_bytes(pubkey_der)
        data_path.write_bytes(data)
        sig_path.write_bytes(signature)
        run_openssl(
            [
                "dgst",
                "-sha256",
                "-verify",
                str(pub_path),
                "-keyform",
                "DER",
                "-signature",
                str(sig_path),
                str(data_path),
            ]
        )


def create_extension_zip(src_dir: Path) -> bytes:
    with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as tmp:
        zip_path = Path(tmp.name)
    try:
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
            for root, dirs, files in os.walk(src_dir):
                dirs[:] = sorted(d for d in dirs if d not in EXCLUDE_DIRS)
                root_path = Path(root)
                for fname in sorted(files):
                    fpath = root_path / fname
                    rel = fpath.relative_to(src_dir)
                    if fname in EXCLUDE_FILES or fpath.suffix.lower() in EXCLUDE_EXTS:
                        continue
                    arcname = rel.as_posix()
                    zf.write(fpath, arcname)
        return zip_path.read_bytes()
    finally:
        zip_path.unlink(missing_ok=True)


def build_crx3(pubkey_der: bytes, crx_id: bytes, key_path: Path, zip_bytes: bytes) -> bytes:
    # SignedData { optional bytes crx_id = 1; }
    signed_header_data = pb_bytes(1, crx_id)

    # Signature covers: "CRX3 SignedData\x00" + uint32le(len(signed_header_data)) + signed_header_data + zip_bytes
    prefix = b"CRX3 SignedData\x00" + struct.pack("<I", len(signed_header_data))
    to_sign = prefix + signed_header_data + zip_bytes
    signature = sign_sha256(key_path, to_sign)
    verify_sha256(pubkey_der, to_sign, signature)

    # AsymmetricKeyProof { optional bytes public_key = 1; optional bytes signature = 2; }
    proof = pb_bytes(1, pubkey_der) + pb_bytes(2, signature)

    # CrxFileHeader {
    #   repeated AsymmetricKeyProof sha256_with_rsa = 2;
    #   optional bytes signed_header_data = 10000;
    # }
    header = pb_bytes(2, proof) + pb_bytes(10000, signed_header_data)

    return b"Cr24" + struct.pack("<II", 3, len(header)) + header + zip_bytes


def write_updates_xml(out_xml: Path, ext_id: str, version: str, crx_url: str) -> None:
    gupdate = ET.Element(
        "gupdate",
        {
            "xmlns": "http://www.google.com/update2/response",
            "protocol": "2.0",
        },
    )
    app = ET.SubElement(gupdate, "app", {"appid": ext_id})
    ET.SubElement(
        app,
        "updatecheck",
        {
            "codebase": crx_url,
            "version": version,
        },
    )
    xml_bytes = ET.tostring(gupdate, encoding="utf-8", xml_declaration=True)
    out_xml.parent.mkdir(parents=True, exist_ok=True)
    out_xml.write_bytes(xml_bytes + b"\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Pack a Chromium/Helium extension into CRX3 + updates.xml")
    parser.add_argument("--src", default=str(Path(__file__).resolve().parent), help="Extension directory")
    parser.add_argument(
        "--key",
        default=str(Path(__file__).resolve().parent.parent / "helium-adblock-key.pem"),
        help="Path to RSA-2048 private key (.pem). Generated if missing.",
    )
    parser.add_argument("--out", default="", help="Output .crx path (default: <src>/dist/terminal-browse-adblock.crx)")
    parser.add_argument("--xml", default="", help="Output updates.xml path (default: <src>/dist/updates.xml)")
    parser.add_argument(
        "--crx-url",
        default="",
        help="HTTPS URL where the .crx file will be hosted (used in updates.xml)",
    )
    args = parser.parse_args()

    src_dir = Path(args.src).resolve()
    key_path = Path(args.key).resolve()
    manifest_path = src_dir / "manifest.json"
    if not manifest_path.is_file():
        print(f"ERROR: manifest.json not found in {src_dir}", file=sys.stderr)
        return 1

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    version = manifest["version"]
    out_crx = Path(args.out).resolve() if args.out else (src_dir / "dist" / "terminal-browse-adblock.crx")
    out_xml = Path(args.xml).resolve() if args.xml else (src_dir / "dist" / "updates.xml")

    crx_url = args.crx_url
    if not crx_url:
        crx_url = (
            f"https://github.com/duoprog4/slop/releases/download/"
            f"v{version}/terminal-browse-adblock.crx"
        )

    ensure_key(key_path)
    pubkey_der = get_public_key_der(key_path)
    crx_id, ext_id = compute_extension_id(pubkey_der)
    zip_bytes = create_extension_zip(src_dir)
    crx_bytes = build_crx3(pubkey_der, crx_id, key_path, zip_bytes)

    out_crx.parent.mkdir(parents=True, exist_ok=True)
    out_crx.write_bytes(crx_bytes)
    write_updates_xml(out_xml, ext_id, version, crx_url)

    sha256 = hashlib.sha256(crx_bytes).hexdigest()
    print(f"Extension ID : {ext_id}")
    print(f"Version      : {version}")
    print(f"CRX output   : {out_crx} ({len(crx_bytes):,} bytes)")
    print(f"CRX SHA-256  : {sha256}")
    print(f"Signature    : VERIFIED (CRX3 / SHA-256 with RSA)")
    print(f"Updates XML  : {out_xml}")
    print(f"Codebase URL : {crx_url}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
