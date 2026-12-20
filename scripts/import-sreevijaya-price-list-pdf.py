#!/usr/bin/env python3
"""
Parse Astral / Sree Vijaya price list PDF into prisma/data/sree-vijaya-catalog.json.

Each row is a product code with size (cm / inch), list price, and optional generic
family (e.g. "Pipe SDR-11 (3 metre length)" as in image.png).

  ~/.grok/venvs/office/bin/python scripts/import-sreevijaya-price-list-pdf.py \\
    "/mnt/c/Users/vlaks/Downloads/All Product Price List as on 26.06.26.pdf"
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pdfplumber

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "apps/backend/prisma/data/sree-vijaya-catalog.json"
DEFAULT_PDF = Path("/mnt/c/Users/vlaks/Downloads/All Product Price List as on 26.06.26.pdf")

ROW_RE = re.compile(
    r"(?P<cm>\d+(?:\.\d+)?)\s+(?P<inch>[\d½¼¾]+(?:\s*inch)?|½|¾|¼|[\d]+½)\s+"
    r"(?P<code>M\d{9,10})\^?\s+(?P<pkg>\d{1,3})\s+(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})"
)
FALLBACK_ROW_RE = re.compile(
    r"\b(?P<code>M\d{9,10})\^?\s+(?P<pkg>\d{1,3})\s+(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})\b"
)
HSN_RE = re.compile(r"HSN\s*CODE:\s*(\d{4,8})", re.I)
GENERIC_HDR_RE = re.compile(
    r"(PIPE\s+(?:SDR[- ]?[\d.]+|CTS[^\(]*|CPVC[^\)]*|SCHEDULE\s*\d+)[^\n]{0,40}"
    r"(?:\(\s*\d+\s*METRE\s*LENGTH\s*\))?)",
    re.I,
)
BRAND = "Astral · Price list 26.06.2026"
SKIP_HEADER = re.compile(r"^(Size|Product|Std\.|Price|PIPES|FITTINGS|WATER|Page)\b", re.I)
_NOISE_EXACT = frozenset({"note:", "note", "notes:", "notes"})


def clean_pdf_label(raw: str | None) -> str | None:
    """Fix reversed Astral PDF fragments (e.g. ':etoN' → discard as 'Note:')."""
    if not raw:
        return None
    text = " ".join(raw.split()).strip()
    if not text:
        return None
    if text.lower() in _NOISE_EXACT:
        return None
    # Common reversed footnote prefix on price-list pages
    if text.startswith(":") and 2 <= len(text) <= 20 and text[1:].replace(" ", "").isalpha():
        flipped = text[::-1]
        if flipped.lower().rstrip(":") in ("note", "notes"):
            return None
        text = flipped
    # Reversed heading with trailing junk (#, ^)
    stripped = text.rstrip("#^ ")
    if stripped and stripped == stripped[::-1] and not any(ch.isdigit() for ch in stripped):
        rev = stripped[::-1]
        if re.search(r"(PIPE|FITTING|VALVE|TANK|ADHESIVE|CABLE|PRODUCT|PORTABLE|ANCILLARY)", rev, re.I):
            text = rev
    if text.lower() in _NOISE_EXACT or text.startswith(":"):
        return None
    if len(text) < 3 or is_garbage_label(text):
        return None
    return text


def normalise_generic(raw: str) -> str:
    text = " ".join(raw.split())
    text = re.sub(r"\s*\(\s*(\d+)\s*METRE\s*LENGTH\s*\)", r" (\1m length)", text, flags=re.I)
    text = text.replace("METRE", "m").replace("Metre", "m")
    cleaned = clean_pdf_label(text)
    return (cleaned or text)[:200]


def is_garbage_label(text: str) -> bool:
    if not text:
        return True
    low = text.lower().strip()
    if low in _NOISE_EXACT:
        return True
    if re.match(r"^:[a-z]+$", low):
        return True
    if "yltrohs" in low or (low.endswith("#") and len(low) <= 12):
        return True
    # Mostly symbols / no vowels → extracted noise, not a product title
    letters = [ch for ch in low if ch.isalpha()]
    if letters and not any(ch in "aeiou" for ch in letters):
        return True
    return False


def infer_family_from_code(code: str) -> str | None:
    if code.startswith("M003606"):
        return "Pipes Ringfit"
    if code.startswith("M004901"):
        return "Fittings"
    if code.startswith("M192"):
        return "Ancillary products"
    return None


def infer_generic_from_code(code: str) -> str | None:
    """Astral M511xxYYZZ: family 511 + SDR digits + length + size index."""
    family = infer_family_from_code(code)
    if family:
        return family
    m = re.match(r"^M511(\d{2})(\d{2})\d{2}$", code)
    if m:
        sdr_code, length_code = m.groups()
        sdr_map = {
            "11": "SDR-11",
            "13": "SDR-13.5",
            "09": "CTS SDR-09",
            "40": "Schedule 40",
            "80": "CTS SDR",
        }
        sdr = sdr_map.get(sdr_code, f"SDR-{sdr_code}")
        length_map = {"03": "3m", "05": "5m"}
        length = length_map.get(length_code, f"{length_code}")
        return f"Pipe {sdr} ({length} length)"
    return None


def format_inch(frac: str) -> str:
    frac = frac.strip()
    return frac if frac.endswith("inch") else frac


def build_item(
    *,
    code: str,
    price: float,
    pkg: str,
    hsn: str,
    section: str,
    generic_name: str | None,
    cm: str | None,
    inch: str | None,
) -> dict:
    inch_s = format_inch(inch) if inch else None
    size_spec = " · ".join(
        p
        for p in [
            f"{cm} cm" if cm else None,
            f"{inch_s} inch" if inch_s and inch_s.isdigit() else (inch_s if inch_s else None),
            f"Std pkg {pkg}" if pkg else None,
        ]
        if p
    )
    family = (
        clean_pdf_label(generic_name)
        or infer_generic_from_code(code)
        or clean_pdf_label(section)
        or infer_family_from_code(code)
        or "Catalog item"
    )
    section_clean = clean_pdf_label(section) or "Pipes & fittings"
    if cm and inch_s:
        desc = f"{family} · {cm} cm ({inch_s}) · {code}"
    elif generic_name:
        desc = f"{family} · {code}"
    else:
        desc = f"{section_clean} · {code}" if section_clean else code
    return {
        "sku": code,
        "itemCode": code,
        "genericName": family[:200],
        "name": desc[:200],
        "unit": "nos",
        "rate": price,
        "costPrice": round(price * 0.85, 2),
        "mrp": round(price * 1.05, 2),
        "hsn": hsn[:8],
        "gstRate": 18,
        "category": section_clean[:60],
        "brandOrSpec": size_spec[:200] if size_spec else BRAND,
        "qty": 50,
        "reorderPoint": 10,
    }


def generics_on_page(text: str) -> list[str]:
    found: list[str] = []
    for m in GENERIC_HDR_RE.finditer(text):
        g = normalise_generic(m.group(1))
        if g and g not in found:
            found.append(g)
    return found


def parse_pdf(path: Path) -> list[dict]:
    items: dict[str, dict] = {}
    section = "Pipes & fittings"
    hsn = "3917"

    with pdfplumber.open(path) as doc:
        for pg in doc.pages:
            text = pg.extract_text() or ""
            hm = HSN_RE.search(text)
            if hm:
                hsn = hm.group(1)
            lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
            for j, ln in enumerate(lines):
                if HSN_RE.search(ln):
                    for k in range(j - 1, max(j - 8, -1), -1):
                        prev = lines[k]
                        if (
                            4 <= len(prev) <= 80
                            and not SKIP_HEADER.match(prev)
                            and not ROW_RE.search(prev)
                            and not FALLBACK_ROW_RE.search(prev)
                        ):
                            cleaned = clean_pdf_label(prev)
                            if cleaned:
                                section = cleaned[:60]
                            break
                    break

            page_generics = generics_on_page(text)
            generic_idx = 0

            for m in ROW_RE.finditer(text):
                code = m.group("code")
                price = float(m.group("price").replace(",", ""))
                generic = (
                    infer_generic_from_code(code)
                    or clean_pdf_label(page_generics[0] if page_generics else None)
                )
                items[code] = build_item(
                    code=code,
                    price=price,
                    pkg=m.group("pkg"),
                    hsn=hsn,
                    section=section,
                    generic_name=generic,
                    cm=m.group("cm"),
                    inch=m.group("inch"),
                )

            for m in FALLBACK_ROW_RE.finditer(text):
                code = m.group("code")
                if code in items:
                    continue
                price = float(m.group("price").replace(",", ""))
                generic = (
                    infer_generic_from_code(code)
                    or clean_pdf_label(page_generics[0] if page_generics else None)
                )
                items[code] = build_item(
                    code=code,
                    price=price,
                    pkg=m.group("pkg"),
                    hsn=hsn,
                    section=section,
                    generic_name=generic,
                    cm=None,
                    inch=None,
                )

    return [items[k] for k in sorted(items.keys())]


def main() -> int:
    pdf = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PDF
    if not pdf.is_file():
        print(f"PDF not found: {pdf}", file=sys.stderr)
        return 1
    catalog = parse_pdf(pdf)
    if not catalog:
        print("No product codes parsed — check PDF format", file=sys.stderr)
        return 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(catalog, indent=2), encoding="utf-8")
    sample = next((i for i in catalog if i["sku"] == "M511110301"), catalog[0])
    print(f"Wrote {len(catalog)} SKUs to {OUT}")
    print(f"Sample: {sample['sku']} generic={sample.get('genericName')} name={sample['name']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())