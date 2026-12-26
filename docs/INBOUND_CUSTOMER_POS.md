# Customer PO inbox — WhatsApp, Gmail, and upload

Enterprise IM (`enterprise/im-sreevijayasales`): customers send purchase orders by WhatsApp or email; BuildFlow extracts them with an LLM, matches catalog items, and creates a **Sales Order draft**. Someone checks lines against the item master in **PO inbox** and confirms before the order is live (we never auto-confirm).

Never auto-confirmed.

## Flow

```text
WhatsApp / Gmail / Upload
        ↓
InboundOrderMessage (RECEIVED → EXTRACTING → NEEDS_REVIEW)
        ↓
LLM extract + catalog match
        ↓
Sales Order DRAFT  (source WHATSAPP | EMAIL | UPLOAD)
        ↓
Catalog check (PO inbox)
        ↓
Confirm → Sales Order CONFIRMED
   or Discard → REJECTED

Quote / manual (Enterprise IM): DRAFT SO + inbox `NEEDS_REVIEW` (catalog already mapped).
Confirm in **Sales** or **accept** in inbox → CONFIRMED + mailroom OPEN + draft invoice (no stock OUT until dispatch).
```

| Channel | Mechanism |
|---------|-----------|
| **Upload** | **More → PO inbox** → **Upload file** (PDF, image, Excel, CSV, text) |
| **Gmail / email** | IMAP poll every ~60s |
| **WhatsApp** | Linked-device bridge (Baileys) on a **normal** WhatsApp account — **not** Twilio / Meta Cloud API |
| **Quote** | Accepted quote → **Create sales order** → inbox row channel `QUOTE` (lines pre-mapped) |
| **Manual order** | Sales → **New sales order** (Enterprise IM) → inbox row channel `MANUAL` |

UI entry points:

- **PO inbox** — bottom tab (enterprise IM) or **More → PO inbox**; WhatsApp/email ingest, manual upload, map catalog, confirm → sales order
- **PO mailroom board** (enterprise IM, default **Board** view) — accepted POs on the left, **dispatch staging** (draft rides) on the right; **Move to dispatch** or web drag opens the same **Add to ride** sheet as Sales → Ready to ship. Ship-by defaults to **PO received + 3 calendar days** (editable per PO or line; red overdue, yellow due within 24h). Optional **Upload invoice** (third-party billing PDF) → AI match → review → stage on a draft ride only (no stock OUT until **Start ride** on the trip board).
- **Sales** (Orders tab) — **Customer POs** card links to inbox; confirmed orders list here
- **Settings → Customer PO channels** — WhatsApp + email only

API base: `/api/inventory/inbound-orders` (auth + inventory plan required).

Mailroom board API (enterprise IM):

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/mailroom-board` | Kanban columns: `openPos`, `yetToDispatch`, `dispatched` + SLA summary |
| `PATCH` | `/mailroom-board/lane` | Move lines between `OPEN` and `PACKAGING` |
| `PATCH` | `/mailroom-board/ship-by` | Update `expectedDelivery` or per-line `promisedShipBy` |
| `POST` | `/mailroom-board/external-invoice` | Upload dispatch proof → LLM extract + fuzzy match |
| `POST` | `/mailroom-board/mailroom-dispatch/:documentId/confirm` | Vehicle + approved matches → stock OUT + `DISPATCHED` lane |
| `POST` | `/mailroom-board/mailroom-dispatch/:documentId/reject` | Reject proof; lines stay in `PACKAGING` |
| `POST` | `/mailroom-board/direct-dispatch` | Enterprise sales: vehicle dispatch without prior drag |

---

## Prerequisite: LLM

Extraction needs an OpenAI-compatible LLM on the enterprise backend (Render).

```text
LLM_API_URL=https://api.deepseek.com
LLM_API_KEY=...
LLM_MODEL=deepseek-v4-flash
LLM_VISION_MODEL=deepseek-v4-flash
```

Any OpenAI-compatible base URL works (OpenAI, DeepSeek, etc.).

- **`LLM_MODEL`** — post-login **chatbot** and text-only steps (catalog reconcile for ambiguous PO lines). Production default: **`deepseek-v4-flash`**.
- **`LLM_VISION_MODEL`** — **inbound PO** photo / scan analysis (multimodal). Defaults to the same model; override if your provider uses a different vision-capable id.

Vision runs when the message has **image** attachments, when extracted PDF text is very sparse, or when text extraction returns no line items but images are present.

Redeploy after changing. Without LLM, messages may still ingest but status becomes `FAILED` with an extraction error.

Optional: per-company LLM via Settings → Integrations (`CompanyIntegration` provider `LLM`).

Also ensure the **item master** (catalog) has the products customers order, so lines can match.

---

## Configure Gmail (IMAP)

Use a dedicated inbox when possible (e.g. `orders@…` forwarded to Gmail, or a dedicated Gmail). Personal inboxes work but are noisier.

### 1. Google Account

1. Open [Google Account → Security](https://myaccount.google.com/security).
2. Enable **2-Step Verification**.
3. Create an **App password** (app = Mail).  
   Use this app password in BuildFlow — **not** the normal Gmail password.

### 2. BuildFlow Settings

Sign in as **OWNER** → Inventory → **Settings** → **Customer PO channels** → **Order email (IMAP)**:

| Field | Value |
|-------|--------|
| IMAP host | `imap.gmail.com` |
| Port | `993` |
| Username | Full Gmail address |
| Password | Google **app password** |
| Folder | `INBOX` (or a Gmail label folder if you filter POs there) |

1. Click **Save inbox** (also marks existing Gmail as already seen — **only new mail** is ingested).
2. Click **Test connection** — expect a success message.
3. Optional: **Skip old mail** if you connected IMAP before and still see backlog risk — advances the IMAP cursor to now.
4. **Stop Gmail ingest** pauses polling (credentials stay saved); use **Save inbox** when you reconnect.
5. Ask customers to email POs as **PDF / image / Excel attachments** to that address.

The backend worker polls configured inboxes about every **60 seconds**. Only messages with **ingestible attachments** are pulled in (PDF, spreadsheet, image, or explicit file attachments)—not plain-text mail that merely mentions “order” in the subject or body.

### Other mail providers

Any IMAP mailbox works (Outlook, Zoho, custom). Typical ports: `993` (TLS). Use the provider’s IMAP host and an app-specific password if required.

---

## Configure WhatsApp (normal account)

This links the owner’s everyday WhatsApp as a **companion device** (same idea as WhatsApp Web). It is **not** the official WhatsApp Business Cloud API and **not** Twilio.

### Caveats (read before connecting)

- Against Meta’s Terms of Service; account restriction / disconnect is possible.
- Session can expire; reconnect via QR when status is not `CONNECTED`.
- v1 processes **1:1 chats** only (group chats ignored).
- Keep **Upload file** in PO inbox as the reliable fallback (PDF, image, or Excel).

### Steps

1. Sign in as **OWNER** → **Settings** → **Customer PO channels** → **WhatsApp**.
2. Click **Connect / show QR**.
3. On the phone: WhatsApp → **Linked devices** → **Link a device** → scan the **QR image** shown in BuildFlow Settings.
4. Wait until status is **CONNECTED** (phone number may appear). If the QR expires, tap **Connect / show QR** again.
5. Customers send **PO attachments** (PDF, Excel, or a photo/scan) in a direct chat to that WhatsApp number.

**Hybrid pipeline:** WhatsApp, Gmail, and upload only accept **PDF / Excel / document-sized images** (no text-only chats or tiny stickers). Each file is sent to the LLM, which sets **`isPurchaseOrder`** and is the **final judge** — non-POs are discarded (email/WhatsApp) or marked **FAILED** (manual upload). Code heuristics apply only when the model omits `isPurchaseOrder` (legacy JSON).

**Session lifetime:** The bridge stays linked until you tap **Disconnect** in BuildFlow (logout from the server) or remove the device under the phone’s **Linked devices**. Temporary drops (including code **515** right after QR) auto-reconnect without clearing the session. Only a WhatsApp **401 logged out** (phone removed the device) clears creds and asks for QR again.

To unlink: **Disconnect** in Settings (clears the linked session).

---

## Check and confirm

1. Open **More → PO inbox** (or **Settings → Open PO inbox**, or **Sales → Open PO inbox**).
2. Open an item showing **Check items** (UI for `NEEDS_REVIEW`) or **Needs attention** (`FAILED`).
3. Check customer name. Use the **split mapper**: PO lines on the left, stock catalog on the right (side-by-side on tablet/desktop; on phone, tap a line then pick from catalog). One catalog item per PO line (1:1); search the catalog on the right; ★ marks AI suggestions; trash drops a line; × clears a mapping.
4. **Confirm as sales order** → if any kept line is still unmapped, you can **add it to stock master** and map it in one step, then confirm.  
   **Ignore this PO** → marks the PO rejected and **cancels** the linked draft sales order (it disappears from Sales → Orders draft list).  
   **Delete** (trash while not yet confirmed) removes the customer PO **and** cancels the linked **draft** sales order. After **Confirm**, the PO cannot be deleted from the inbox (use Sales for the live order). Deleting a **draft** on **Sales → Orders** that came from a customer PO also removes the inbox row.

**Learned mappings:** When you confirm (or save mappings while reviewing), approved description/SKU → catalog links are stored company-wide. The next upload with the same wording auto-matches before fuzzy catalog scoring (no vector search in v1). Matching scans **material** catalogue rows only, with a token index for fuzzy suggestions on large masters.

Statuses (API): `RECEIVED` → `EXTRACTING` → `NEEDS_REVIEW` → `ACCEPTED` | `REJECTED` | `FAILED`.  
On **Sales → Orders**, drafts from PO ingest show a **Customer PO** badge; while the inbox still needs a catalog check, **Confirm** is replaced by **Check in PO inbox**.

---

## Ops checklist

- [ ] Render has `LLM_API_URL` / `LLM_API_KEY` / `LLM_MODEL` (and `LLM_VISION_MODEL` if not using the default)
- [ ] After deploy, run `prisma migrate deploy` on the enterprise DB (includes `inbound_catalog_aliases` for learned PO→catalog mappings). Until then, PO ingest still works but mappings are not saved.
- [ ] Catalog items exist for common PO lines
- [ ] Gmail: app password saved, Test connection OK
- [ ] WhatsApp: linked and status CONNECTED (optional)
- [ ] Backend process running (API starts email poller + WhatsApp bridge on boot)
- [ ] Smoke: upload a sample PO PDF → appears in PO inbox → confirm → see Sales order with **Customer PO** badge

---

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| Status `FAILED`, “AI extraction is not configured” | Missing `LLM_*` on Render / company LLM |
| Status `FAILED`, no extractable text | Blurry photo / scanned PDF; retake or send clearer file |
| Gmail Test connection fails | Wrong app password, 2FA off, or “less secure” blocked — use App password + IMAP enabled |
| Gmail never ingests | Worker not running; no PO file attached — send **PDF / image / Excel**; text-only mail is skipped |
| WhatsApp message received but no PO inbox row | Send the PO as **PDF / Excel / image** (document or clear photo); stickers, voice notes, and text-only chats are ignored. |
| WhatsApp stuck on QR / DISCONNECTED | Rescan; phone online; avoid linking too many devices; session cleared after Disconnect |
| Phone shows linked device but Settings stays **CONNECTING** / **RECONNECTING** | Phone “Linked devices” only means creds exist — the **Render server** must hold an open socket (**CONNECTED**). After deploy/restart the API reopens automatically; wait ~30s or tap **Retry connect**. If it never reaches **CONNECTED**, Disconnect in Settings and on the phone, then scan QR again. |
| Status RECONNECTING / old “Disconnected (515)” after scan | **Normal.** After QR pair WhatsApp forces a socket restart (code 515). Phone already shows the device as linked; BuildFlow must reopen the session — wait for **CONNECTED**. Use **Retry connect** if it stays stuck; if still failing, Disconnect on phone + in Settings and scan again |
| Lines unmatched | Map in the split mapper, or confirm to **add to stock master** for that line |
| Confirm blocked | Every kept line needs a catalog `resourceId` (map, create master, or drop the line) |

---

## Related code

- Service: `apps/backend/src/services/inbound-order.service.ts`, `inbound-catalog-alias.service.ts`
- Review UI: `apps/mobile/components/inventory/InboundPoLineMapper.tsx`
- Email worker: `apps/backend/src/services/email-inbox.worker.ts`
- WhatsApp worker: `apps/backend/src/services/whatsapp-bridge.worker.ts`
- Routes: `/api/inventory/inbound-orders`
- Mobile: `apps/mobile/app/inventory/inbound-orders.tsx`, Settings inbound card
- Branch overview: [ENTERPRISE_IM_BRANCH.md](./ENTERPRISE_IM_BRANCH.md)
