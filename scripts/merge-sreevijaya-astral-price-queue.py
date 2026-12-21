#!/usr/bin/env python3
"""
Merge astral_remaining_verification_queue.csv into sree-vijaya-catalog.json.

PDF list prices win when present in sree-vijaya-pdf-price-index.json; CSV price_inr
is fallback and cross-check only.

  ~/.grok/venvs/office/bin/python scripts/merge-sreevijaya-astral-price-queue.py
  ~/.grok/venvs/office/bin/python scripts/merge-sreevijaya-astral-price-queue.py /path/to/queue.csv
"""
from __future__ import annotations

import csv
import json
import re
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CATALOG_PATH = REPO / "apps/backend/prisma/data/sree-vijaya-catalog.json"
PRICE_INDEX_PATH = REPO / "apps/backend/prisma/data/sree-vijaya-pdf-price-index.json"
DEFAULT_CSV = Path(
    "/mnt/c/Users/vlaks/Downloads/astral_remaining_verification_queue.csv"
)
REPORTS_DIR = REPO / "reports"
BRAND = "Astral · Price list 26.06.2026"

DEFAULT_QTY = 50
DEFAULT_REORDER = 10


def normalize_product_code(raw: str) -> str:
    return raw.strip().rstrip("Øø^*").strip()


def round_money(v: float) -> float:
    return round(v, 2)


def pricing_from_list_price(list_price: float) -> dict[str, float]:
    rate = round_money(list_price)
    return {
        "rate": rate,
        "costPrice": round_money(rate * 0.85),
        "mrp": round_money(rate * 1.05),
    }


def category_from_sku(sku: str, hsn: str | None) -> str:
    if sku.startswith("M481"):
        return "PP SWR"
    if sku.startswith("M482"):
        return "PP SWR"
    if sku.startswith("M"):
        return "Pipes"
    if hsn and hsn.startswith("8481"):
        return "Valves & accessories"
    return "Accessories"


def generic_from_sku(sku: str) -> str:
    if sku.startswith("M481"):
        return "PP SWR pipe"
    if sku.startswith("M482"):
        return "PP SWR fitting"
    if re.fullmatch(r"M\d{9,10}", sku):
        return "Astral pipe / fitting"
    return "Astral accessory"


def stub_catalog_item(sku: str, *, hsn: str, list_price: float) -> dict:
    prices = pricing_from_list_price(list_price)
    family = generic_from_sku(sku)
    name = f"{family} · {sku}"[:200]
    return {
        "sku": sku,
        "itemCode": sku,
        "genericName": family[:200],
        "name": name,
        "unit": "nos",
        **prices,
        "hsn": (hsn or "39174000")[:8],
        "gstRate": 18,
        "category": category_from_sku(sku, hsn)[:60],
        "brandOrSpec": BRAND[:200],
        "qty": DEFAULT_QTY,
        "reorderPoint": DEFAULT_REORDER,
    }


def hsn_verified(field_verification: str) -> bool:
    if not field_verification:
        return False
    try:
        data = json.loads(field_verification)
        return data.get("hsn_code") == "verified"
    except json.JSONDecodeError:
        return False


def first_page_hint(occurrences: str) -> int | None:
    if not occurrences:
        return None
    try:
        data = json.loads(occurrences)
        if data and isinstance(data, list) and "page" in data[0]:
            return int(data[0]["page"])
    except (json.JSONDecodeError, TypeError, ValueError):
        return None
    return None


def load_pdf_prices() -> dict[str, float]:
    if not PRICE_INDEX_PATH.is_file():
        raise SystemExit(
            f"Missing {PRICE_INDEX_PATH}; run scripts/import-sreevijaya-price-list-pdf.py first"
        )
    data = json.loads(PRICE_INDEX_PATH.read_text(encoding="utf-8"))
    raw = data.get("prices") or {}
    return {normalize_product_code(k): float(v) for k, v in raw.items()}


def load_catalog() -> dict[str, dict]:
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    return {item["sku"]: item for item in catalog}


def apply_list_price_to_item(item: dict, list_price: float) -> None:
    prices = pricing_from_list_price(list_price)
    item["rate"] = prices["rate"]
    item["costPrice"] = prices["costPrice"]
    item["mrp"] = prices["mrp"]


def merge(csv_path: Path) -> dict:
    pdf_prices = load_pdf_prices()
    by_sku = load_catalog()

    report = {
        "csv_path": str(csv_path),
        "priced_from_pdf": 0,
        "priced_from_csv_fallback": 0,
        "pdf_csv_mismatch": [],
        "created_skus": [],
        "updated_prices": 0,
        "json_only_skus": [],
        "csv_rows_skipped": 0,
    }

    csv_skus: set[str] = set()

    with csv_path.open(newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        for row in reader:
            raw_code = (row.get("product_code") or "").strip()
            if not raw_code:
                report["csv_rows_skipped"] += 1
                continue
            sku = normalize_product_code(raw_code)
            csv_skus.add(sku)

            try:
                csv_price = float(row.get("price_inr") or "")
            except ValueError:
                report["csv_rows_skipped"] += 1
                continue

            pdf_price = pdf_prices.get(sku)
            if pdf_price is not None:
                list_price = pdf_price
                report["priced_from_pdf"] += 1
                if abs(pdf_price - csv_price) > 0.01:
                    report["pdf_csv_mismatch"].append(
                        {
                            "sku": sku,
                            "pdf": pdf_price,
                            "csv": csv_price,
                            "page": first_page_hint(row.get("occurrences") or ""),
                        }
                    )
            else:
                list_price = csv_price
                report["priced_from_csv_fallback"] += 1

            hsn = (row.get("hsn_code") or "").strip()

            if sku in by_sku:
                item = by_sku[sku]
                apply_list_price_to_item(item, list_price)
                report["updated_prices"] += 1
                if (
                    hsn
                    and hsn_verified(row.get("field_verification") or "")
                    and not (item.get("hsn") or "").strip()
                ):
                    item["hsn"] = hsn[:8]
            else:
                item = stub_catalog_item(sku, hsn=hsn, list_price=list_price)
                by_sku[sku] = item
                report["created_skus"].append(sku)

    json_only = sorted(set(by_sku.keys()) - csv_skus)
    report["json_only_skus"] = json_only
    # Keep JSON-only rows (3 SKUs) with PDF prices refreshed if present
    for sku in json_only:
        if sku in pdf_prices:
            apply_list_price_to_item(by_sku[sku], pdf_prices[sku])
            report["priced_from_pdf"] += 1
            report["updated_prices"] += 1

    merged = [by_sku[k] for k in sorted(by_sku.keys())]
    CATALOG_PATH.write_text(json.dumps(merged, indent=2), encoding="utf-8")

    report["catalog_sku_count"] = len(merged)
    report["pdf_index_sku_count"] = len(pdf_prices)
    return report


def main() -> int:
    csv_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_CSV
    if not csv_path.is_file():
        print(f"CSV not found: {csv_path}", file=sys.stderr)
        return 1

    report = merge(csv_path)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    report_path = REPORTS_DIR / f"sree-vijaya-price-merge-{date.today().isoformat()}.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print(f"Wrote {report['catalog_sku_count']} SKUs to {CATALOG_PATH}")
    print(
        f"priced_from_pdf={report['priced_from_pdf']} "
        f"priced_from_csv_fallback={report['priced_from_csv_fallback']} "
        f"pdf_csv_mismatch={len(report['pdf_csv_mismatch'])} "
        f"created={len(report['created_skus'])} "
        f"json_only={len(report['json_only_skus'])}"
    )
    print(f"Report: {report_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())