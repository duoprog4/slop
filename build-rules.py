#!/usr/bin/env python3
"""
Builds a zero-latency, subdomain-deduplicated Chromium MV3 declarativeNetRequest
ruleset (rules-domains.json) from Peter Lowe, EasyList, and AdGuard Base.
Uses only Python stdlib.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

CHUNK_SIZE = 1000
MAX_TOTAL_DOMAINS = 40000
USER_AGENT = "Terminal-Browse-AdBlock-Builder/1.0"

PETER_LOWE_URL = (
    "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=nohtml&showintro=0&mimetype=plaintext"
)
EASYLIST_URL = "https://easylist.to/easylist/easylist.txt"
ADGUARD_BASE_URL = "https://filters.adtidy.org/extension/chromium/filters/2.txt"

DOMAIN_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)
IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")

EXC_RE = re.compile(r"^@@\|\|([a-z0-9.-]+)\^(?:\$(?:all|document|third-party|3p))?$")
ANY_RE = re.compile(r"^\|\|([a-z0-9.-]+)\^(?:\$(?:all|popup|popunder|document))?$")
TP_RE = re.compile(
    r"^\|\|([a-z0-9.-]+)\^\$(?:third-party|3p)"
    r"(?:,(?:script|subdocument|image|xmlhttprequest|media|popup|popunder|frame|object|other|ping|websocket))*$"
)

# Never block these domains (specific ad subdomains like imasdk.googleapis.com
# and edge.ads.twitch.tv are blocked separately in rules.json).
SAFE_DOMAINS = {
    "twitch.tv",
    "ttvnw.net",
    "jtvnw.net",
    "youtube.com",
    "youtu.be",
    "googlevideo.com",
    "ytimg.com",
    "ggpht.com",
    "google.com",
    "gstatic.com",
    "googleapis.com",
    "github.com",
    "githubusercontent.com",
    "cloudflare.com",
    "cloudfront.net",
    "akamaized.net",
    "fastly.net",
    "jsdelivr.net",
    "unpkg.com",
    "discord.com",
    "discordapp.com",
    "steampowered.com",
    "steamcommunity.com",
    "microsoft.com",
    "apple.com",
    "amazon.com",
    "reddit.com",
    "redd.it",
    "x.com",
    "twitter.com",
    "twimg.com",
    "wikipedia.org",
    "wikimedia.org",
    "localhost",
}


def is_valid_domain(d: str) -> bool:
    if not d or len(d) > 253 or IP_RE.match(d):
        return False
    return bool(DOMAIN_RE.match(d))


def fetch_text(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8", errors="replace")


def is_safe_or_ancestor(domain: str) -> bool:
    # Block neither SAFE_DOMAINS nor any parent suffix of a SAFE_DOMAIN.
    if domain in SAFE_DOMAINS:
        return True
    suffix = "." + domain
    return any(s.endswith(suffix) for s in SAFE_DOMAINS)


def has_ancestor_in(domain: str, domain_set: set[str]) -> bool:
    parts = domain.split(".")
    for i in range(1, len(parts) - 1):
        parent = ".".join(parts[i:])
        if parent in domain_set:
            return True
    return False


def dedupe_subdomains(domains: set[str]) -> set[str]:
    kept: set[str] = set()
    for d in sorted(domains, key=lambda s: (s.count("."), s)):
        if not has_ancestor_in(d, kept):
            kept.add(d)
    return kept


def parse_peter_lowe(text: str, any_party: set[str]) -> int:
    count = 0
    for raw in text.splitlines():
        line = raw.strip().lower()
        if not line or line.startswith("#") or line.startswith("!"):
            continue
        if is_valid_domain(line):
            any_party.add(line)
            count += 1
    return count


def parse_abp_list(
    text: str,
    any_party: set[str],
    third_party: set[str],
    allow_exceptions: set[str],
) -> tuple[int, int, int]:
    c_any = c_tp = c_exc = 0
    for raw in text.splitlines():
        line = raw.strip().lower()
        if not line or line.startswith("!") or line.startswith("["):
            continue
        if "$domain=" in line or "~" in line or "##" in line or "#@#" in line or "#?#" in line:
            continue
        m = EXC_RE.match(line)
        if m:
            d = m.group(1).strip(".")
            if is_valid_domain(d):
                allow_exceptions.add(d)
                c_exc += 1
            continue
        m = ANY_RE.match(line)
        if m:
            d = m.group(1).strip(".")
            if is_valid_domain(d):
                any_party.add(d)
                c_any += 1
            continue
        m = TP_RE.match(line)
        if m:
            d = m.group(1).strip(".")
            if is_valid_domain(d):
                third_party.add(d)
                c_tp += 1
            continue
    return c_any, c_tp, c_exc


def main() -> int:
    out_path = Path(__file__).resolve().parent / "rules-domains.json"
    any_party: set[str] = set()
    third_party: set[str] = set()
    allow_exceptions: set[str] = set()
    sources_ok = 0

    try:
        text = fetch_text(PETER_LOWE_URL)
        n = parse_peter_lowe(text, any_party)
        print(f"Peter Lowe   : {n:,} domains")
        sources_ok += 1
    except Exception as exc:
        print(f"WARN Peter Lowe failed: {exc}", file=sys.stderr)

    for label, url in (("EasyList", EASYLIST_URL), ("AdGuard Base", ADGUARD_BASE_URL)):
        try:
            text = fetch_text(url)
            ca, ct, ce = parse_abp_list(text, any_party, third_party, allow_exceptions)
            print(f"{label:12s} : {ca:,} any-party, {ct:,} 3p, {ce:,} exceptions")
            sources_ok += 1
        except Exception as exc:
            print(f"WARN {label} failed: {exc}", file=sys.stderr)

    if sources_ok < 2:
        print(f"ERROR: Only {sources_ok}/3 filter sources succeeded.", file=sys.stderr)
        return 1

    # Apply exceptions & safety allowlist
    any_party -= allow_exceptions
    third_party -= allow_exceptions
    any_party = {d for d in any_party if not is_safe_or_ancestor(d)}
    third_party = {d for d in third_party if not is_safe_or_ancestor(d)}

    # Deduplicate subdomains
    any_party = dedupe_subdomains(any_party)
    third_party = {
        d for d in third_party if d not in any_party and not has_ancestor_in(d, any_party)
    }
    third_party = dedupe_subdomains(third_party)

    # Deterministic cap if upstream lists ever spike
    any_sorted = sorted(any_party)
    tp_sorted = sorted(third_party)
    if len(any_sorted) + len(tp_sorted) > MAX_TOTAL_DOMAINS:
        keep_any = min(len(any_sorted), MAX_TOTAL_DOMAINS)
        any_sorted = any_sorted[:keep_any]
        tp_sorted = tp_sorted[: max(0, MAX_TOTAL_DOMAINS - keep_any)]

    total_domains = len(any_sorted) + len(tp_sorted)
    if total_domains < 3000:
        print(f"ERROR: Only {total_domains} domains parsed (expected >= 3000).", file=sys.stderr)
        return 1

    rules: list[dict] = []
    rule_id = 1
    for i in range(0, len(any_sorted), CHUNK_SIZE):
        rules.append(
            {
                "id": rule_id,
                "priority": 1,
                "action": {"type": "block"},
                "condition": {"requestDomains": any_sorted[i : i + CHUNK_SIZE]},
            }
        )
        rule_id += 1

    for i in range(0, len(tp_sorted), CHUNK_SIZE):
        rules.append(
            {
                "id": rule_id,
                "priority": 1,
                "action": {"type": "block"},
                "condition": {
                    "requestDomains": tp_sorted[i : i + CHUNK_SIZE],
                    "domainType": "thirdParty",
                },
            }
        )
        rule_id += 1

    payload = json.dumps(rules, separators=(",", ":"), ensure_ascii=True)
    out_path.write_bytes(payload.encode("utf-8"))

    print(
        f"Wrote {out_path.name}: {len(any_sorted):,} any-party + {len(tp_sorted):,} 3p = "
        f"{total_domains:,} domains in {len(rules)} rules ({len(payload):,} bytes)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
