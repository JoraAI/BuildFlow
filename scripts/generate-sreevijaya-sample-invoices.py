#!/usr/bin/env python3
"""
One tax invoice PDF per Sree Vijaya Sales catalog SKU (prisma/data/sree-vijaya-catalog.json).
Output: Windows Downloads when on WSL (if detectable), else ~/Downloads/sree-vijaya-sales-sample-invoices/
"""
from __future__ import annotations

import os
import re
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CATALOG_JSON = REPO / "apps/backend/prisma/data/sree-vijaya-catalog.json"

SUPPLIER = "Sree Vijaya Sales"
SUPPLIER_GSTIN = "36AABCS9999S1Z9"
SUPPLIER_ADDR = "Hyderabad, Telangana 500001"
BUYER = "Hyderabad Metro Rail Project"
BUYER_GSTIN = "36AABCH1234M1Z5"

# PO mailroom board fixtures — SKUs must exist on master (Sri Lakshmi / SLC-PO-4481)
def mailroom_po_invoices(catalog: list[dict]) -> list[dict]:
    skus = [c["sku"] for c in catalog]
    pick = lambda pref: next((s for s in skus if s.startswith(pref) or pref in s), skus[0] if skus else pref)
    a, b = pick("M511110301"), pick("M511110302")
    return [
        {
            "sku": a,
            "qty": 120,
            "unit": "nos",
            "po": "SLC-PO-4481",
            "buyer": "Sri Lakshmi Contractors",
            "buyer_gstin": "36AABCL4481M1Z5",
            "ship_by": "2026-12-23",
            "file_tag": f"{a}-120nos",
        },
        {
            "sku": b,
            "qty": 60,
            "unit": "nos",
            "po": "SLC-PO-4481",
            "buyer": "Sri Lakshmi Contractors",
            "buyer_gstin": "36AABCL4481M1Z5",
            "ship_by": "2026-12-23",
            "file_tag": f"{b}-60nos",
        },
    ]

_SKIP_WIN_USERS = frozenset(
    {"All Users", "Default", "Default User", "Public", "WsiAccount"}
)


def default_out_dir() -> Path:
    """Prefer File Explorer Downloads on WSL (/mnt/c/Users/.../Downloads)."""
    subdir = "sree-vijaya-sales-sample-invoices"
    win_users = Path("/mnt/c/Users")
    downloads_roots: list[Path] = []
    if win_users.is_dir():
        for user_dir in win_users.iterdir():
            if not user_dir.is_dir() or user_dir.name in _SKIP_WIN_USERS:
                continue
            downloads = user_dir / "Downloads"
            if downloads.is_dir():
                downloads_roots.append(downloads)
    if len(downloads_roots) == 1:
        return downloads_roots[0] / subdir
    return Path.home() / "Downloads" / subdir


def load_catalog() -> list[dict]:
    import json

    raw = json.loads(CATALOG_JSON.read_text(encoding="utf-8"))
    return [
        {
            "name": i["name"],
            "unit": i["unit"],
            "rate": float(i["rate"]),
            "hsn": str(i["hsn"]),
            "gstRate": float(i["gstRate"]),
            "sku": i["sku"],
            "brandOrSpec": i.get("brandOrSpec", ""),
        }
        for i in raw
        if i.get("sku")
    ]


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


def catalog_by_sku(catalog: list[dict]) -> dict[str, dict]:
    return {i["sku"]: i for i in catalog}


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

    catalog = load_catalog()
    if not catalog:
        print(f"Empty catalog at {CATALOG_JSON}", file=sys.stderr)
        return 1

    out_dir = default_out_dir()
    out_dir.mkdir(parents=True, exist_ok=True)

    expected_names: set[str] = set()
    for idx, item in enumerate(catalog, start=1):
        safe = re.sub(r"[^A-Za-z0-9_-]+", "-", item["sku"]).strip("-")
        expected_names.add(f"invoice-{idx:02d}-{safe}.pdf")

    by_sku = catalog_by_sku(catalog)
    for idx, spec in enumerate(mailroom_po_invoices(catalog), start=1):
        if spec["sku"] not in by_sku:
            continue
        po_safe = re.sub(r"[^A-Za-z0-9_-]+", "-", spec["po"]).strip("-")
        expected_names.add(f"invoice-po-{po_safe}-{idx:02d}-{spec['file_tag']}.pdf")

    removed = 0
    for old in out_dir.glob("*.pdf"):
        if old.name not in expected_names:
            old.unlink()
            removed += 1
    if removed:
        print(f"Removed {removed} stale invoice PDF(s)")

    for idx, item in enumerate(catalog, start=1):
        safe = re.sub(r"[^A-Za-z0-9_-]+", "-", item["sku"]).strip("-")
        inv_no = f"SVS-TEST-{idx:02d}-{item['sku']}"
        filename = f"invoice-{idx:02d}-{safe}.pdf"
        build_pdf(item, out_dir / filename, inv_no)
        print(out_dir / filename)

    mailroom_count = 0
    for idx, spec in enumerate(mailroom_po_invoices(catalog), start=1):
        item = by_sku.get(spec["sku"])
        if not item:
            print(f"Skip mailroom invoice — SKU {spec['sku']} not in catalog", file=sys.stderr)
            continue
        po_safe = re.sub(r"[^A-Za-z0-9_-]+", "-", spec["po"]).strip("-")
        filename = f"invoice-po-{po_safe}-{idx:02d}-{spec['file_tag']}.pdf"
        inv_no = f"SVS-{spec['po']}-{spec['sku']}"
        build_pdf(
            item,
            out_dir / filename,
            inv_no,
            qty=float(spec["qty"]),
            buyer=spec["buyer"],
            buyer_gstin=spec["buyer_gstin"],
            customer_po=spec["po"],
            ship_by=spec["ship_by"],
        )
        print(out_dir / filename)
        mailroom_count += 1

    print(
        f"\nCreated {len(catalog)} catalog invoice PDFs"
        f" + {mailroom_count} mailroom PO PDFs in {out_dir}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())