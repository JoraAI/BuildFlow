#!/usr/bin/env python3
"""Generate Sree Vijaya Sales item master + inbound PO test files. Run from repo root or this folder."""
from __future__ import annotations

import csv
from datetime import date
import json
from pathlib import Path

OUT = Path(__file__).resolve().parent

COMPANY = "Sree Vijaya Sales"
GSTIN = "36AABCS9999S1Z9"
STATE = "Telangana"

def _catalog_json_path() -> Path:
    env = __import__("os").environ.get("SREE_VIJAYA_CATALOG_JSON")
    if env:
        return Path(env)
    here = Path(__file__).resolve()
    repo_root = here.parents[2]
    candidates = [repo_root / "apps/backend/prisma/data/sree-vijaya-catalog.json"]
    for p in candidates:
        if p.is_file():
            return p
    raise FileNotFoundError(
        "sree-vijaya-catalog.json not found — run scripts/import-sreevijaya-price-list-pdf.py"
    )


CATALOG: list[dict] = json.loads(_catalog_json_path().read_text(encoding="utf-8"))


def build_po_fixtures(catalog: list[dict]) -> tuple[dict, dict]:
    def line_from(item: dict, qty: float) -> dict:
        return {
            "desc": item["name"],
            "sku": item["sku"],
            "hsn": item["hsn"],
            "qty": qty,
            "unit": item["unit"],
            "rate": item["rate"],
            "in_master": True,
        }

    po1_lines = [
        line_from(catalog[i], qty)
        for i, qty in zip(range(min(5, len(catalog))), [10, 20, 15, 8, 12])
    ]
    po_master_only = {
        "customer": "Hyderabad Metro Builders Pvt Ltd",
        "customer_gstin": "36AABCH7421M1Z8",
        "po_number": "HMB/PO/2026/0142",
        "po_date": date(2026, 6, 26),
        "delivery": "Site delivery · Hyderabad",
        "lines": po1_lines,
    }
    po2_lines = [
        line_from(catalog[i], qty)
        for i, qty in zip(range(min(3, len(catalog))), [120, 60, 30])
    ]
    po2_lines += [
        {
            "desc": "PVC Electrical Conduit 25mm (heavy)",
            "sku": "",
            "hsn": "3917",
            "qty": 300,
            "unit": "rmt",
            "rate": 42,
            "in_master": False,
        },
        {
            "desc": "Unknown fitting 99mm",
            "sku": "",
            "hsn": "3917",
            "qty": 50,
            "unit": "nos",
            "rate": 199,
            "in_master": False,
        },
    ]
    po_mixed = {
        "customer": "Sri Lakshmi Contractors",
        "customer_gstin": "36AAICS5522P1Z4",
        "po_number": "SLC-PO-4481",
        "po_date": date(2026, 6, 26),
        "delivery": "Godown delivery · Gandhinagar yard",
        "lines": po2_lines,
    }
    return po_master_only, po_mixed


def qa_master_catalog(full_catalog: list[dict]) -> list[dict]:
    """Small item master for inbound QA — SKUs on PO-01 and PO-02 master lines only."""
    po1, po2 = build_po_fixtures(full_catalog)
    by_sku = {item["sku"]: item for item in full_catalog if item.get("sku")}
    ordered_skus: list[str] = []
    for line in po1["lines"] + [ln for ln in po2["lines"] if ln.get("in_master")]:
        sku = (line.get("sku") or "").strip()
        if sku and sku not in ordered_skus:
            ordered_skus.append(sku)
    return [by_sku[sku] for sku in ordered_skus if sku in by_sku]


MASTER_HEADERS = [
    "company_name",
    "gstin",
    "state",
    "item_name",
    "generic_name",
    "sku",
    "item_code",
    "unit",
    "category",
    "hsn_sac_code",
    "gst_rate_percent",
    "sale_rate_inr",
    "cost_price_inr",
    "mrp_inr",
    "brand_or_spec",
    "reorder_point",
    "opening_stock_qty",
]



def master_rows():
    for item in CATALOG:
        yield {
            "company_name": COMPANY,
            "gstin": GSTIN,
            "state": STATE,
            "item_name": item["name"],
            "generic_name": item.get("genericName") or "",
            "sku": item["sku"],
            "item_code": item["sku"],
            "unit": item["unit"],
            "category": item["category"],
            "hsn_sac_code": item["hsn"],
            "gst_rate_percent": item["gstRate"],
            "sale_rate_inr": item["rate"],
            "cost_price_inr": item["costPrice"],
            "mrp_inr": item["mrp"],
            "brand_or_spec": item["brandOrSpec"],
            "reorder_point": item["reorderPoint"],
            "opening_stock_qty": item["qty"],
        }


def write_csv(path: Path):
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=MASTER_HEADERS)
        w.writeheader()
        w.writerows(master_rows())


def write_master_xlsx(path: Path):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = "Item master"
    ws.append(MASTER_HEADERS)
    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="D9E2F3")
    for row in master_rows():
        ws.append([row[h] for h in MASTER_HEADERS])
    meta = wb.create_sheet("About")
    meta["A1"] = "Inventory"
    meta["B1"] = COMPANY
    meta["A2"] = "GSTIN"
    meta["B2"] = GSTIN
    meta["A3"] = "Source"
    meta["B3"] = (
        f"Rows: {len(CATALOG)} SKUs "
        "(full Astral list in prisma/data/sree-vijaya-catalog.json)"
    )
    ws.freeze_panes = "A2"
    wb.save(path)


def po_lines_xlsx_rows(po: dict) -> list[list]:
    header = ["S.No", "Description", "SKU", "HSN", "Qty", "Unit", "Rate (INR)", "Amount (INR)"]
    rows = [header]
    for i, line in enumerate(po["lines"], 1):
        amt = line["qty"] * line["rate"]
        rows.append([i, line["desc"], line.get("sku", ""), line["hsn"], line["qty"], line["unit"], line["rate"], amt])
    return rows


def write_po_xlsx(path: Path, po: dict, tag: str):
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = "Purchase Order"
    bold = Font(bold=True)
    ws["A1"], ws["B1"] = "Supplier (Bill To)", COMPANY
    ws["A1"].font = bold
    ws["A2"], ws["B2"] = "Supplier GSTIN", GSTIN
    ws["A3"], ws["B3"] = "Buyer", po["customer"]
    ws["A4"], ws["B4"] = "Buyer GSTIN", po["customer_gstin"]
    ws["A5"], ws["B5"] = "PO Number", po["po_number"]
    ws["A6"], ws["B6"] = "PO Date", po["po_date"].isoformat()
    ws["A7"], ws["B7"] = "Delivery", po["delivery"]
    ws["A8"], ws["B8"] = "Test tag", tag
    start = 10
    table = po_lines_xlsx_rows(po)
    for r_idx, row in enumerate(table, start=start):
        for c_idx, val in enumerate(row, start=1):
            ws.cell(r_idx, c_idx, val)
    for cell in ws[start]:
        cell.font = bold
    wb.save(path)


def write_po_pdf(path: Path, po: dict, tag: str):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    styles = getSampleStyleSheet()
    story = []
    story.append(Paragraph(f"<b>PURCHASE ORDER</b> — {tag}", styles["Title"]))
    story.append(Spacer(1, 6 * mm))
    meta = [
        ["Supplier", COMPANY, "Buyer", po["customer"]],
        ["Supplier GSTIN", GSTIN, "Buyer GSTIN", po["customer_gstin"]],
        ["PO No.", po["po_number"], "Date", po["po_date"].strftime("%d-%b-%Y")],
        ["Delivery", po["delivery"], "", ""],
    ]
    mt = Table(meta, colWidths=[28 * mm, 62 * mm, 28 * mm, 62 * mm])
    mt.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.25, colors.grey), ("FONTNAME", (0, 0), (-1, -1), "Helvetica"), ("FONTSIZE", (0, 0), (-1, -1), 9)]))
    story.append(mt)
    story.append(Spacer(1, 8 * mm))

    body = styles["BodyText"]
    headers = [Paragraph(f"<b>{h}</b>", body) for h in ["#", "Description", "HSN", "Qty", "Unit", "Rate", "Amount"]]
    data = [headers]
    total = 0
    for i, line in enumerate(po["lines"], 1):
        amt = line["qty"] * line["rate"]
        total += amt
        sku_note = f" ({line['sku']})" if line.get("sku") else ""
        data.append([
            Paragraph(str(i), body),
            Paragraph(line["desc"] + sku_note, body),
            Paragraph(str(line["hsn"]), body),
            Paragraph(str(line["qty"]), body),
            Paragraph(line["unit"], body),
            Paragraph(f"{line['rate']:.2f}", body),
            Paragraph(f"{amt:,.2f}", body),
        ])
    data.append(["", Paragraph("<b>Total (taxable)</b>", body), "", "", "", "", Paragraph(f"<b>{total:,.2f}</b>", body)])
    tbl = Table(data, colWidths=[8 * mm, 68 * mm, 18 * mm, 16 * mm, 14 * mm, 22 * mm, 28 * mm], repeatRows=1)
    tbl.setStyle(TableStyle([("GRID", (0, 0), (-1, -2), 0.25, colors.grey), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story.append(tbl)
    story.append(Spacer(1, 6 * mm))
    story.append(Paragraph("Authorized signatory: ___________________", styles["Normal"]))
    SimpleDocTemplate(str(path), pagesize=A4, rightMargin=18 * mm, leftMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm).build(story)


def write_po_image(path: Path, po: dict, tag: str):
    from PIL import Image, ImageDraw, ImageFont

    w, h = 1200, 1600
    img = Image.new("RGB", (w, h), "white")
    draw = ImageDraw.Draw(img)
    try:
        title_font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 36)
        head_font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 22)
        body_font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 20)
        small_font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 17)
    except OSError:
        title_font = head_font = body_font = small_font = ImageFont.load_default()

    y = 40
    draw.text((40, y), f"PURCHASE ORDER — {tag}", fill="black", font=title_font)
    y += 56
    for line in [
        f"To: {COMPANY}  GSTIN {GSTIN}",
        f"From: {po['customer']}  GSTIN {po['customer_gstin']}",
        f"PO: {po['po_number']}   Date: {po['po_date'].strftime('%d/%m/%Y')}",
        f"Ship to: {po['delivery']}",
    ]:
        draw.text((40, y), line, fill="#222", font=body_font)
        y += 32
    y += 16
    draw.line((40, y, w - 40, y), fill="#999", width=2)
    y += 20
    draw.text((40, y), "S#  Description                          HSN   Qty    Unit   Rate", fill="black", font=head_font)
    y += 34
    total = 0
    for i, line in enumerate(po["lines"], 1):
        amt = line["qty"] * line["rate"]
        total += amt
        desc = (line["desc"][:36] + "…") if len(line["desc"]) > 37 else line["desc"]
        row = f"{i:>2}  {desc:<37} {line['hsn']:<5} {line['qty']:<6} {line['unit']:<6} {line['rate']}"
        draw.text((40, y), row, fill="#111", font=small_font)
        y += 28
    y += 12
    draw.text((40, y), f"Taxable total INR {total:,.2f}", fill="black", font=head_font)
    y += 40
    draw.text((40, y), "Sign & stamp", fill="#444", font=body_font)
    # Slight JPEG noise simulation for realism
    img.save(path, quality=92, optimize=True)


ASSET_FILENAMES = [
    "sree-vijaya-sales-item-master.csv",
    "sree-vijaya-sales-item-master.xlsx",
    "po-01-master-items-only.xlsx",
    "po-02-master-plus-unknown-items.xlsx",
    "po-01-master-items-only.pdf",
    "po-02-master-plus-unknown-items.pdf",
    "po-01-master-items-only.jpg",
    "po-02-master-plus-unknown-items.jpg",
]

_SKIP_WIN_USERS = frozenset({"All Users", "Default", "Default User", "Public", "WsiAccount"})


def _windows_downloads_out() -> Path | None:
    """Prefer File Explorer Downloads on WSL when exactly one user profile has Downloads."""
    win_users = Path("/mnt/c/Users")
    roots: list[Path] = []
    if win_users.is_dir():
        for user_dir in win_users.iterdir():
            if not user_dir.is_dir() or user_dir.name in _SKIP_WIN_USERS:
                continue
            downloads = user_dir / "Downloads"
            if downloads.is_dir():
                roots.append(downloads)
    if len(roots) != 1:
        return None
    return roots[0] / "sree-vijaya-sales"


def generate_into(out: Path, catalog: list[dict], *, full_master: bool = False) -> None:
    global OUT, CATALOG
    OUT = out
    CATALOG = catalog if full_master else qa_master_catalog(catalog)
    out.mkdir(parents=True, exist_ok=True)
    po_master_only, po_mixed = build_po_fixtures(catalog)

    write_csv(out / "sree-vijaya-sales-item-master.csv")
    write_master_xlsx(out / "sree-vijaya-sales-item-master.xlsx")

    write_po_xlsx(out / "po-01-master-items-only.xlsx", po_master_only, "master-items-only")
    write_po_xlsx(out / "po-02-master-plus-unknown-items.xlsx", po_mixed, "master-plus-unknown")

    write_po_pdf(out / "po-01-master-items-only.pdf", po_master_only, "master items only")
    write_po_pdf(out / "po-02-master-plus-unknown-items.pdf", po_mixed, "master + unknown items")

    write_po_image(out / "po-01-master-items-only.jpg", po_master_only, "master only")
    write_po_image(out / "po-02-master-plus-unknown-items.jpg", po_mixed, "mixed")

    print(f"Wrote assets under {out}")


def main() -> int:
    import argparse
    import shutil

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out",
        type=Path,
        help="Output directory (default: Windows Downloads/sree-vijaya-sales on WSL, else this folder)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Use first N SKUs from catalog for item master (matches Neon seed --limit=N)",
    )
    args = parser.parse_args()

    catalog = json.loads(_catalog_json_path().read_text(encoding="utf-8"))
    if args.limit is not None and args.limit > 0:
        catalog = catalog[: args.limit]
    repo_out = Path(__file__).resolve().parent
    primary = args.out or _windows_downloads_out() or repo_out
    generate_into(primary, catalog, full_master=args.limit is not None and args.limit > 0)

    if primary.resolve() != repo_out.resolve():
        repo_out.mkdir(parents=True, exist_ok=True)
        for name in ASSET_FILENAMES:
            shutil.copy2(primary / name, repo_out / name)
        print(f"Synced {len(ASSET_FILENAMES)} files to {repo_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())