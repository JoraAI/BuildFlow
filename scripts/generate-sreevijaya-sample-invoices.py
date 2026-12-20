#!/usr/bin/env python3
"""
One tax invoice PDF per SKU listed in the sree-vijaya-sales item master CSV
(Downloads/sree-vijaya-sales on WSL, else repo downloads copy).

Output folder: <sree-vijaya-sales>/sample-invoices/ (one PDF per row on the QA item master).
"""
from __future__ import annotations

import csv
import re
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
MASTER_CSV_NAME = "sree-vijaya-sales-item-master.csv"

SUPPLIER = "Sree Vijaya Sales"
SUPPLIER_GSTIN = "36AABCS9999S1Z9"
SUPPLIER_ADDR = "Hyderabad, Telangana 500001"
BUYER = "Hyderabad Metro Rail Project"
BUYER_GSTIN = "36AABCH1234M1Z5"

_SKIP_WIN_USERS = frozenset(
    {"All Users", "Default", "Default User", "Public", "WsiAccount"}
)


def _windows_downloads_roots() -> list[Path]:
    win_users = Path("/mnt/c/Users")
    roots: list[Path] = []
    if win_users.is_dir():
        for user_dir in win_users.iterdir():
            if not user_dir.is_dir() or user_dir.name in _SKIP_WIN_USERS:
                continue
            downloads = user_dir / "Downloads"
            if downloads.is_dir():
                roots.append(downloads)
    return roots


def default_qa_pack_dir() -> Path:
    """Folder that contains sree-vijaya-sales-item-master.csv (same layout as generate_assets)."""
    import os

    env = os.environ.get("SREE_VIJAYA_QA_PACK")
    if env:
        return Path(env)
    roots = _windows_downloads_roots()
    if len(roots) == 1:
        return roots[0] / "sree-vijaya-sales"
    return REPO / "downloads/sree-vijaya-sales"


def default_out_dir() -> Path:
    return default_qa_pack_dir() / "sample-invoices"


def resolve_master_csv() -> Path:
    pack = default_qa_pack_dir()
    path = pack / MASTER_CSV_NAME
    if path.is_file():
        return path
    repo_copy = REPO / "downloads/sree-vijaya-sales" / MASTER_CSV_NAME
    if repo_copy.is_file():
        return repo_copy
    raise FileNotFoundError(
        f"Item master not found at {path} — run downloads/sree-vijaya-sales/generate_assets.py first"
    )


def load_catalog_from_master_csv(master_csv: Path) -> list[dict]:
    """Invoice lines only for SKUs present on the sree-vijaya-sales item master."""
    items: list[dict] = []
    with master_csv.open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            sku = (row.get("sku") or row.get("item_code") or "").strip()
            if not sku:
                continue
            items.append(
                {
                    "name": row.get("item_name") or sku,
                    "unit": row.get("unit") or "nos",
                    "rate": float(row.get("sale_rate_inr") or 0),
                    "hsn": str(row.get("hsn_sac_code") or ""),
                    "gstRate": float(row.get("gst_rate_percent") or 18),
                    "sku": sku,
                    "brandOrSpec": row.get("brand_or_spec") or "",
                }
            )
    return items


def qty_for_unit(unit: str) -> float:
    u = unit.lower()
    if u == "kg":
        return 500.0
    if u == "rmt":
        return 120.0
    if u == "sheet":
        return 25.0
    if u == "bag":
        return 40.0
    if u == "box":
        return 10.0
    if u == "pair":
        return 50.0
    if u == "nos":
        return 24.0
    if u == "pack":
        return 30.0
    return 10.0


def build_pdf(
    item: dict,
    out_path: Path,
    inv_no: str,
    *,
    qty: float | None = None,
    buyer: str | None = None,
    buyer_gstin: str | None = None,
    customer_po: str | None = None,
    ship_by: str | None = None,
) -> None:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    qty = qty if qty is not None else qty_for_unit(item["unit"])
    bill_to = buyer or BUYER
    bill_gstin = buyer_gstin or BUYER_GSTIN
    rate = item["rate"]
    taxable = round(qty * rate, 2)
    gst_rate = item["gstRate"]
    cgst = round(taxable * (gst_rate / 2) / 100, 2)
    sgst = round(taxable * (gst_rate / 2) / 100, 2)
    total = round(taxable + cgst + sgst, 2)
    inv_date = date.today().isoformat()

    styles = getSampleStyleSheet()
    body = styles["BodyText"]
    title = styles["Title"]

    story = [
        Paragraph("TAX INVOICE", title),
        Spacer(1, 6),
        Paragraph(f"<b>{SUPPLIER}</b><br/>GSTIN: {SUPPLIER_GSTIN}<br/>{SUPPLIER_ADDR}", body),
        Spacer(1, 8),
        Paragraph(
            f"Invoice No: <b>{inv_no}</b><br/>Date: {inv_date}<br/>"
            + (
                f"Customer PO: <b>{customer_po}</b><br/>Ship by: {ship_by}<br/>"
                if customer_po
                else ""
            )
            + f"Bill To: <b>{bill_to}</b><br/>GSTIN: {bill_gstin}",
            body,
        ),
        Spacer(1, 12),
    ]

    half = gst_rate / 2
    cell = lambda t: Paragraph(str(t), body)
    rows = [
        [
            Paragraph("<b>#</b>", body),
            Paragraph("<b>Description</b>", body),
            Paragraph("<b>HSN</b>", body),
            Paragraph("<b>Qty</b>", body),
            Paragraph("<b>Unit</b>", body),
            Paragraph("<b>Rate</b>", body),
            Paragraph("<b>Taxable</b>", body),
        ],
        [
            cell("1"),
            cell(f"{item['name']} ({item['sku']})<br/><i>{item['brandOrSpec']}</i>"),
            cell(item["hsn"]),
            cell(f"{qty:g}"),
            cell(item["unit"]),
            cell(f"₹{rate:g}"),
            cell(f"₹{taxable:,.2f}"),
        ],
    ]
    col_w = [8 * mm, 62 * mm, 14 * mm, 14 * mm, 14 * mm, 18 * mm, 22 * mm]
    tbl = Table(rows, colWidths=col_w, repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
            ]
        )
    )
    story.append(tbl)
    story.append(Spacer(1, 10))
    story.append(
        Paragraph(
            f"CGST @ {half:g}%: ₹{cgst:,.2f} &nbsp;|&nbsp; SGST @ {half:g}%: ₹{sgst:,.2f}<br/>"
            f"<b>Invoice total: ₹{total:,.2f}</b>",
            body,
        )
    )
    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "<i>Sample invoice for BuildFlow QA — dispatch proof / external invoice match.</i>",
            styles["Italic"],
        )
    )

    doc = SimpleDocTemplate(str(out_path), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm)
    doc.build(story)


def main() -> int:
    try:
        from reportlab.lib.pagesizes import A4  # noqa: F401
    except ImportError:
        print("Install reportlab: python3 -m pip install reportlab", file=sys.stderr)
        return 1

    try:
        master_csv = resolve_master_csv()
    except FileNotFoundError as e:
        print(str(e), file=sys.stderr)
        return 1

    catalog = load_catalog_from_master_csv(master_csv)
    if not catalog:
        print(f"No SKUs in item master: {master_csv}", file=sys.stderr)
        return 1

    out_dir = default_out_dir()
    out_dir.mkdir(parents=True, exist_ok=True)

    expected_names: set[str] = set()
    for idx, item in enumerate(catalog, start=1):
        safe = re.sub(r"[^A-Za-z0-9_-]+", "-", item["sku"]).strip("-")
        expected_names.add(f"invoice-{idx:04d}-{safe}.pdf")

    removed = 0
    for old in out_dir.glob("*.pdf"):
        if old.name not in expected_names:
            old.unlink()
            removed += 1
    if removed:
        print(f"Removed {removed} stale invoice PDF(s)")

    def sample_invoice_qty(item: dict, index: int) -> float | None:
        """QA fixture quantities (override generic qty_for_unit)."""
        if index == 1 or item["sku"] == "M003606005":
            return 1.0
        return None

    for idx, item in enumerate(catalog, start=1):
        safe = re.sub(r"[^A-Za-z0-9_-]+", "-", item["sku"]).strip("-")
        inv_no = f"SVS-TEST-{idx:04d}-{item['sku']}"
        filename = f"invoice-{idx:04d}-{safe}.pdf"
        build_pdf(item, out_dir / filename, inv_no, qty=sample_invoice_qty(item, idx))
        if idx <= 3 or idx == len(catalog):
            print(out_dir / filename)
        elif idx == 4:
            print("  …")

    print(
        f"\nCreated {len(catalog)} invoice PDF(s) from {master_csv}"
        f"\nOutput: {out_dir}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())