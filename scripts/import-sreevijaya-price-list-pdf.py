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
PRICE_INDEX_OUT = REPO / "apps/backend/prisma/data/sree-vijaya-pdf-price-index.json"
DEFAULT_PDF = Path("/mnt/c/Users/vlaks/Downloads/All Product Price List as on 26.06.26.pdf")

NON_M_PRICE_RE = re.compile(
    r"(?P<code>(?:[0-9]{1,4}|[A-Z0-9]{2,6})[\w-]{1,16})\s*[Øø*^]?\s+-\s+"
    r"(?P<pkg>\d{1,3})\s+(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})",
    re.I,
)
M_BROAD_PRICE_RE = re.compile(
    r"\b(?P<code>M\d{9,10})\^?\s+(?P<pkg>\d{1,3})\s+(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})"
)


def normalize_product_code(raw: str) -> str:
    return raw.strip().rstrip("Øø^*").strip()


def parse_price_amount(raw: str) -> float:
    return float(raw.replace(",", ""))

ROW_RE = re.compile(
    r"(?P<cm>\d+(?:\.\d+)?)\s+(?P<inch>[\d½¼¾]+(?:\s*inch)?|½|¾|¼|[\d]+½)\s+"
    r"(?P<code>M\d{9,10})\^?\s+(?P<pkg>\d{1,3})\s+(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})"
)
FALLBACK_ROW_RE = re.compile(
    r"\b(?P<code>M\d{9,10})\^?\s+(?P<pkg>\d{1,3})\s+(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})\b"
)
# Astral Advanced PP SWR (page stamp "MCGM APPROVED" is not a product name)
SWR_PIPE_M_ROW_RE = re.compile(
    r"(?P<cm>\d+(?:\.\d+)?)\s+"
    r"(?:(?P<len>\d+)\s*)?M\s+"
    r"(?P<socket>S/S|D/S)\s+"
    r"(?:NEW\s+)?"
    r"(?P<code>M481\d{6})\^?\s+"
    r"(?P<pkg>\d{1,3})\s+"
    r"(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})",
    re.I,
)
SWR_PIPE_RFT_ROW_RE = re.compile(
    r"(?P<cm>\d+(?:\.\d+)?)\s+"
    r"(?P<len>\d+)\s+RFT\s+"
    r"(?P<socket>S/S|D/S)\s+"
    r"(?:NEW\s+)?"
    r"(?P<code>M481\d{6})\^?\s+"
    r"(?P<pkg>\d{1,3})\s+"
    r"(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})",
    re.I,
)
SWR_FIT_ROW_RE = re.compile(
    r"(?P<cm>\d+(?:\.\d+)?)\s+"
    r"(?P<code>M482\d{6})\*?\^?\s+"
    r"(?P<pkg>\d{1,3})\s+"
    r"(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})",
    re.I,
)
_SECTION_NOISE_RE = re.compile(
    r"^(?:APPROVED|MCGM|THE ADVANCED|PIPES|FITTINGS|PIPES\s+PIPES)$",
    re.I,
)
HSN_RE = re.compile(r"HSN\s*CODE:\s*(\d{4,8})", re.I)
GENERIC_HDR_RE = re.compile(
    r"(PIPE\s+(?:SDR[- ]?[\d.]+|CTS[^\(]*|CPVC[^\)]*|SCHEDULE\s*\d+)[^\n]{0,40}"
    r"(?:\(\s*\d+\s*METRE\s*LENGTH\s*\))?)",
    re.I,
)
BRAND = "Astral · Price list 26.06.2026"
SKIP_HEADER = re.compile(r"^(Size|Product|Std\.|Price|PIPES|FITTINGS|WATER|Page)\b", re.I)
_NOISE_EXACT = frozenset(
    {"note:", "note", "notes:", "notes", "approved", "mcgm", "pipes", "fittings"}
)
_KNOWN_JUNK_RE = re.compile(
    r"gnicudortn|introducing|above\s+marks|laes\s*retaw|retaw\s*laes|yltrohs|"
    r"quantity\s+as\s+per|\.redro\b",
    re.I,
)
_FAMILY_ALIASES: dict[str, str] = {
    "pipes ringfit": "Pipe Ringfit",
    "pipe ringfit": "Pipe Ringfit",
    "fittings": "Fitting",
    "fitting": "Fitting",
    "ancillary products": "Ancillary product",
    "ancillary product": "Ancillary product",
    "lead-free portable": "Lead-free portable",
    "ring fit drainage system": "Ringfit drainage fitting",
    "drainage system": "Drainage fitting",
    "pp swr pipe": "PP SWR pipe",
    "pp swr fitting": "PP SWR fitting",
    "pp swr system": "PP SWR system",
    "the advanced pp swr system": "PP SWR system",
    "catalog item": "Catalog item",
}


def _strip_label_punctuation(text: str) -> str:
    return re.sub(r"^[\^,#*;]+\s*", "", text).strip()


def is_reversed_marketing(text: str) -> bool:
    """Sidebar / footer text (e.g. ',gnicudortnI' → 'Introducing')."""
    core = _strip_label_punctuation(text).replace(" ", "")
    if len(core) < 4:
        return False
    rev = core[::-1].lower()
    if rev.startswith(("introducing", "introduc", "water sales", "short")):
        return True
    return bool(_KNOWN_JUNK_RE.search(text))


def clean_pdf_label(raw: str | None) -> str | None:
    """Fix reversed Astral PDF fragments (e.g. ':etoN' → discard as 'Note:')."""
    if not raw:
        return None
    text = _strip_label_punctuation(" ".join(raw.split()).strip())
    if not text:
        return None
    if is_reversed_marketing(text):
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
    low = _strip_label_punctuation(text.lower().strip())
    if is_reversed_marketing(text):
        return True
    if low in _NOISE_EXACT:
        return True
    if re.match(r"^:[a-z]+$", low):
        return True
    if _KNOWN_JUNK_RE.search(low) or "yltrohs" in low or (low.endswith("#") and len(low) <= 12):
        return True
    # Mostly symbols / no vowels → extracted noise, not a product title
    letters = [ch for ch in low if ch.isalpha()]
    if letters and not any(ch in "aeiou" for ch in letters):
        return True
    return False


def normalize_family(label: str) -> str:
    key = _strip_label_punctuation(label).lower()
    if key in _FAMILY_ALIASES:
        return _FAMILY_ALIASES[key]
    s = " ".join(label.split())
    s = re.sub(r"\((\d+)m\s*length\)", r"(\1 m length)", s, flags=re.I)
    if s.isupper() and len(s) > 3:
        s = s.title()
        s = s.replace("Sdr-", "SDR-").replace("Cts ", "CTS ").replace("Pp ", "PP ")
    return s[:200]


def canonical_family_name(raw: str | None, code: str) -> str:
    inferred = infer_generic_from_code(code) or infer_family_from_code(code)
    cleaned = clean_pdf_label(raw) if raw else None
    if cleaned and not is_garbage_label(cleaned):
        key = _strip_label_punctuation(cleaned).lower()
        if key in _FAMILY_ALIASES:
            return _FAMILY_ALIASES[key]
        if cleaned.upper() == cleaned and len(cleaned) > 10 and inferred:
            return normalize_family(inferred)
        return normalize_family(cleaned)
    return normalize_family(inferred or "Catalog item")


def category_from_family(family: str) -> str:
    f = family.lower()
    if "pp swr pipe" in f:
        return "PP SWR system"
    if "pp swr fitting" in f:
        return "PP SWR system"
    if "pipe" in f and "fitting" not in f:
        return "Pipes"
    if "fitting" in f or "valve" in f:
        return "Fittings"
    if "ancillary" in f:
        return "Ancillary products"
    if "portable" in f:
        return "Lead-free portable"
    return "Pipes & fittings"


def format_inch_display(frac: str) -> str:
    frac = frac.strip()
    if not frac:
        return frac
    if frac.endswith("inch"):
        return frac.replace("inch", "in").strip()
    if frac.isdigit() or frac in "½¼¾" or "½" in frac:
        return f"{frac} in"
    return frac


def build_display_name(
    *,
    family: str,
    code: str,
    cm: str | None,
    inch_s: str | None,
    swr_length: str | None,
) -> str:
    parts = [family]
    if cm and inch_s:
        parts.append(f"{cm} cm ({format_inch_display(inch_s)})")
    elif cm:
        if swr_length:
            parts.append(f"{cm} cm · {swr_length}")
        else:
            parts.append(f"{cm} cm")
    return " · ".join(parts + [code])


def detect_page_section(text: str) -> str | None:
    if re.search(r"RING\s+FIT\s+DRAINAGE", text, re.I):
        return "Ringfit drainage system"
    if re.search(r"LEAD[- ]FREE\s+PORTABLE", text, re.I):
        return "Lead-free portable"
    if re.search(r"ANCILLARY\s+PRODUCTS", text, re.I):
        return "Ancillary products"
    if re.search(r"(THE\s+ADVANCED\s+)?PP\s+SWR\s+SYSTEM", text, re.I):
        return "PP SWR system"
    if re.search(r"CONCEALED\s+VALVE", text, re.I):
        return "Concealed valves"
    return None


def infer_family_from_code(code: str) -> str | None:
    if code.startswith("M003606"):
        return "Pipe Ringfit"
    if code.startswith("M004901"):
        return "Fitting"
    if code.startswith("M0065"):
        return "Ringfit fitting"
    if code.startswith("M192"):
        return "Ancillary product"
    if code.startswith(("M212", "M252", "M341", "M342", "M351")):
        return "Ringfit drainage fitting"
    if code.startswith(("M441", "M451")):
        return "Lead-free portable"
    if code.startswith("M481"):
        return "PP SWR pipe"
    if code.startswith("M482"):
        return "Ringfit drainage fitting"
    if code.startswith("M512"):
        return "Concealed valve"
    return None


def socket_label(socket: str) -> str:
    return "double socket (D/S)" if socket.upper() == "D/S" else "single socket (S/S)"


def pick_section_from_hsn_context(lines: list[str], hsn_line_index: int) -> str | None:
    """Prefer PP SWR system title; skip MCGM approval watermark lines."""
    raw: list[str] = []
    for k in range(hsn_line_index - 1, max(hsn_line_index - 12, -1), -1):
        prev = lines[k]
        if (
            len(prev) < 4
            or len(prev) > 80
            or SKIP_HEADER.match(prev)
            or ROW_RE.search(prev)
            or FALLBACK_ROW_RE.search(prev)
            or SWR_PIPE_M_ROW_RE.search(prev)
            or SWR_PIPE_RFT_ROW_RE.search(prev)
            or SWR_FIT_ROW_RE.search(prev)
        ):
            continue
        cleaned = clean_pdf_label(prev)
        if not cleaned or _SECTION_NOISE_RE.match(cleaned.strip()):
            continue
        raw.append(cleaned)
    if not raw:
        return None
    joined = " ".join(reversed(raw))
    if re.search(r"PP\s+SWR", joined, re.I):
        m = re.search(
            r"(THE\s+ADVANCED\s+)?PP\s+SWR\s+SYSTEM", joined, re.I
        )
        if m:
            title = " ".join(m.group(0).split())
            return title[0].upper() + title[1:] if title else "PP SWR system"
    for c in raw:
        if re.search(r"PP|SWR|SYSTEM|ANCILLARY|VALVE|TANK", c, re.I):
            return c[:60]
    return raw[0][:60]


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
        length_map = {"03": "3 m", "05": "5 m"}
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
    swr_socket: str | None = None,
    swr_length: str | None = None,
) -> dict:
    inch_s = format_inch(inch) if inch else None
    size_spec = " · ".join(
        p
        for p in [
            f"{cm} cm" if cm else None,
            swr_length,
            socket_label(swr_socket) if swr_socket else None,
            f"{inch_s} inch" if inch_s and inch_s.isdigit() else (inch_s if inch_s else None),
            f"Std pkg {pkg}" if pkg else None,
        ]
        if p
    )
    family = canonical_family_name(generic_name or section, code)
    desc = build_display_name(
        family=family,
        code=code,
        cm=cm,
        inch_s=inch_s,
        swr_length=swr_length,
    )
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
        "category": category_from_family(family)[:60],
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
            page_section = detect_page_section(text)
            if page_section:
                section = page_section
            lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
            for j, ln in enumerate(lines):
                if HSN_RE.search(ln):
                    picked = pick_section_from_hsn_context(lines, j)
                    if picked and clean_pdf_label(picked):
                        section = normalize_family(picked)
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

            for rx in (SWR_PIPE_M_ROW_RE, SWR_PIPE_RFT_ROW_RE):
                for m in rx.finditer(text):
                    code = m.group("code")
                    price = float(m.group("price").replace(",", ""))
                    length = m.group("len")
                    unit = "m" if rx is SWR_PIPE_M_ROW_RE else "RFT"
                    swr_length = f"{length} {unit}" if length else None
                    items[code] = build_item(
                        code=code,
                        price=price,
                        pkg=m.group("pkg"),
                        hsn=hsn,
                        section=section,
                        generic_name="PP SWR pipe",  # canonical_family_name normalises
                        cm=m.group("cm"),
                        inch=None,
                        swr_socket=m.group("socket"),
                        swr_length=swr_length,
                    )

            for m in SWR_FIT_ROW_RE.finditer(text):
                code = m.group("code")
                if code in items:
                    continue
                price = float(m.group("price").replace(",", ""))
                items[code] = build_item(
                    code=code,
                    price=price,
                    pkg=m.group("pkg"),
                    hsn=hsn,
                    section=section,
                    generic_name="PP SWR fitting",
                    cm=m.group("cm"),
                    inch=None,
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


def build_pdf_price_index(path: Path, catalog_items: list[dict]) -> dict[str, float]:
    """sku → list price from PDF (M-codes + non-M accessory rows)."""
    index: dict[str, float] = {item["sku"]: float(item["rate"]) for item in catalog_items}

    with pdfplumber.open(path) as doc:
        for pg in doc.pages:
            text = pg.extract_text() or ""

            for m in M_BROAD_PRICE_RE.finditer(text):
                code = m.group("code")
                price = parse_price_amount(m.group("price"))
                index[code] = price

            for m in NON_M_PRICE_RE.finditer(text):
                code = normalize_product_code(m.group("code"))
                if not code or code.startswith("M") and re.fullmatch(r"M\d{9,10}", code):
                    continue
                if re.fullmatch(r"M\d{9,10}", code):
                    continue
                price = parse_price_amount(m.group("price"))
                index[code] = price

    return index


def main() -> int:
    pdf = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PDF
    if not pdf.is_file():
        print(f"PDF not found: {pdf}", file=sys.stderr)
        return 1
    catalog = parse_pdf(pdf)
    if not catalog:
        print("No product codes parsed — check PDF format", file=sys.stderr)
        return 1
    price_index = build_pdf_price_index(pdf, catalog)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(catalog, indent=2), encoding="utf-8")
    PRICE_INDEX_OUT.write_text(
        json.dumps(
            {
                "source_pdf": str(pdf),
                "sku_count": len(price_index),
                "prices": price_index,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    sample = next((i for i in catalog if i["sku"] == "M511110301"), catalog[0])
    print(f"Wrote {len(catalog)} SKUs to {OUT}")
    print(f"Wrote {len(price_index)} PDF price entries to {PRICE_INDEX_OUT}")
    print(f"Sample: {sample['sku']} generic={sample.get('genericName')} name={sample['name']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())