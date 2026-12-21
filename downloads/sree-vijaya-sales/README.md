# Sree Vijaya Sales — test data for inbound customer POs

Company: **Sree Vijaya Sales** · GSTIN `36AABCS9999S1Z9` · Telangana  
The **item master files in this folder list only the small QA SKU set** (lines on PO-01 and PO-02 that exist on master). The full Astral materials master lives in `apps/backend/prisma/data/sree-vijaya-catalog.json` (~4,466 SKUs after PDF + verification CSV merge; 115 CSV rows have no list price in the PDF).

**Refresh full master (enterprise Neon):**

```bash
~/.grok/venvs/office/bin/python scripts/import-sreevijaya-price-list-pdf.py \
  "/mnt/c/Users/vlaks/Downloads/All Product Price List as on 26.06.26.pdf"
~/.grok/venvs/office/bin/python scripts/merge-sreevijaya-astral-price-queue.py \
  "/mnt/c/Users/vlaks/Downloads/astral_remaining_verification_queue.csv"
./scripts/use-env.sh im-sreevijayasales
cd apps/backend && pnpm db:sync-sreevijaya-catalog
```

PDF list prices win when present; the CSV is coverage + cross-check (`reports/sree-vijaya-price-merge-*.json`). Faster than full `pnpm db:seed-sreevijaya` for price-only updates.

## Item master (import / reference)

| File | Use |
|------|-----|
| `sree-vijaya-sales-item-master.xlsx` | **5 fixture SKUs** with HSN, GST%, rates (PO master lines) |
| `sree-vijaya-sales-item-master.csv` | Same data for CSV import tools |
| `sample-invoices/` | One tax invoice PDF per fixture SKU (after running the invoice script) |

Refresh from the Astral price list PDF:

```bash
~/.grok/venvs/office/bin/python scripts/import-sreevijaya-price-list-pdf.py \
  "/mnt/c/Users/vlaks/Downloads/All Product Price List as on 26.06.26.pdf"
```

## Sample customer POs (upload in **PO inbox**)

| Scenario | Excel | PDF | Image |
|----------|-------|-----|-------|
| **Only items on master** | `po-01-master-items-only.xlsx` | `po-01-master-items-only.pdf` | `po-01-master-items-only.jpg` |
| **Master + items NOT on master** | `po-02-master-plus-unknown-items.xlsx` | `po-02-master-plus-unknown-items.pdf` | `po-02-master-plus-unknown-items.jpg` |

**PO 01** uses the first five catalog SKUs (master-only). **PO 02** uses three master lines plus off-catalog PVC conduit and an unknown fitting (`SLC-PO-4481`).

## Regenerate binaries

```bash
~/.grok/venvs/office/bin/pip install -q openpyxl reportlab Pillow
~/.grok/venvs/office/bin/python downloads/sree-vijaya-sales/generate_assets.py
```

On WSL with a single Windows user profile, output also syncs under `~/Downloads/sree-vijaya-sales` via `/mnt/c/Users/...`.

Sample tax invoices (one PDF per fixture SKU, written under **`sample-invoices/`** in this folder):

```bash
~/.grok/venvs/office/bin/python scripts/generate-sreevijaya-sample-invoices.py
```

Full DB reset (transactions + old SKUs + re-seed):  
`cd apps/backend && pnpm db:reset-sreevijaya-inventory --name "Sree Vijaya Sales" --yes`