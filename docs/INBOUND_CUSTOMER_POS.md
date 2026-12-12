# Incoming customer POs — WhatsApp, Gmail, and upload

Enterprise IM (`enterprise/im-sreevijayasales`): customers send purchase orders by WhatsApp or email; BuildFlow extracts them with an LLM, matches catalog items, and creates a **Sales Order draft**. A human reviews and confirms before the order is live.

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
Human review (Incoming POs)
        ↓
Confirm → Sales Order CONFIRMED
   or Discard → REJECTED
```

| Channel | Mechanism |
|---------|-----------|
| **Upload** | **Sales** → **Orders** tab → **Customer purchase orders** card → **Upload PO** / **Photo**, or More → Incoming POs |
| **Gmail / email** | IMAP poll every ~60s |
| **WhatsApp** | Linked-device bridge (Baileys) on a **normal** WhatsApp account — **not** Twilio / Meta Cloud API |

UI entry points:

- **More → Incoming POs** — list, upload, review, confirm
- **Sales** (Orders tab) — **Customer purchase orders** card: upload / photo
- **Settings → Incoming customer POs** — WhatsApp + email inbox only

API base: `/api/inventory/inbound-orders` (auth + inventory plan required).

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

Sign in as **OWNER** → Inventory → **Settings** → **Incoming customer POs** → **Order email (IMAP)**:

| Field | Value |
|-------|--------|
| IMAP host | `imap.gmail.com` |
| Port | `993` |
| Username | Full Gmail address |
| Password | Google **app password** |
| Folder | `INBOX` (or a Gmail label folder if you filter POs there) |

1. Click **Save inbox**.
2. Click **Test connection** — expect a success message.
3. Ask customers to email POs (PDF / image / plain text) to that address.

The backend worker polls configured inboxes about every **60 seconds**. Mail that looks like an order (subject/body keywords such as PO, order, qty, etc., or with attachments) is ingested.

### Other mail providers

Any IMAP mailbox works (Outlook, Zoho, custom). Typical ports: `993` (TLS). Use the provider’s IMAP host and an app-specific password if required.

---

## Configure WhatsApp (normal account)

This links the owner’s everyday WhatsApp as a **companion device** (same idea as WhatsApp Web). It is **not** the official WhatsApp Business Cloud API and **not** Twilio.

### Caveats (read before connecting)

- Against Meta’s Terms of Service; account restriction / disconnect is possible.
- Session can expire; reconnect via QR when status is not `CONNECTED`.
- v1 processes **1:1 chats** only (group chats ignored).
- Keep **Upload PO** as the reliable fallback.

### Steps

1. Sign in as **OWNER** → **Settings** → **Incoming customer POs** → **WhatsApp**.
2. Click **Connect / show QR**.
3. On the phone: WhatsApp → **Linked devices** → **Link a device** → scan the **QR image** shown in BuildFlow Settings.
4. Wait until status is **CONNECTED** (phone number may appear). If the QR expires, tap **Connect / show QR** again.
5. Customers send PO text, photos, or PDF documents in a direct chat to that WhatsApp number.

Messages that look like orders (keywords / media) are downloaded, OCR’d if needed, extracted, and appear under **Incoming POs**.

To unlink: **Disconnect** in Settings (clears the linked session).

---

## Review and confirm

1. Open **More → Incoming POs** (or Settings → **Open incoming orders**).
2. Open an item with status **NEEDS_REVIEW** (or **FAILED** to fix mapping after a partial extract).
3. Check customer name; for each line, pick the catalog item if unmatched (or Drop the line).
4. **Confirm sales order** → creates/updates the draft and sets it to **CONFIRMED**.  
   **Discard** → rejects the inbound item and cancels any draft SO.

Statuses: `RECEIVED` → `EXTRACTING` → `NEEDS_REVIEW` → `ACCEPTED` | `REJECTED` | `FAILED`.

---

## Ops checklist

- [ ] Render has `LLM_API_URL` / `LLM_API_KEY` / `LLM_MODEL` (and `LLM_VISION_MODEL` if not using the default)
- [ ] Catalog items exist for common PO lines
- [ ] Gmail: app password saved, Test connection OK
- [ ] WhatsApp: linked and status CONNECTED (optional)
- [ ] Backend process running (API starts email poller + WhatsApp bridge on boot)
- [ ] Smoke: upload a sample PO PDF → appears in Incoming POs → confirm → see Sales order

---

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| Status `FAILED`, “AI extraction is not configured” | Missing `LLM_*` on Render / company LLM |
| Status `FAILED`, no extractable text | Blurry photo / scanned PDF; retake or send clearer file |
| Gmail Test connection fails | Wrong app password, 2FA off, or “less secure” blocked — use App password + IMAP enabled |
| Gmail never ingests | Worker not running; mail filtered; subject doesn’t look like an order — try attachment + “PO” in subject |
| WhatsApp stuck on QR / DISCONNECTED | Rescan; phone online; avoid linking too many devices; session cleared after Disconnect |
| Status RECONNECTING / old “Disconnected (515)” after scan | **Normal.** After QR pair WhatsApp forces a socket restart (code 515). Phone already shows the device as linked; BuildFlow must reopen the session — wait for **CONNECTED**. Use **Retry connect** if it stays stuck; if still failing, Disconnect on phone + in Settings and scan again |
| Lines unmatched | Add/rename catalog SKUs; map manually in review before Confirm |
| Confirm blocked | Every kept line needs a catalog `resourceId` |

---

## Related code

- Service: `apps/backend/src/services/inbound-order.service.ts`
- Email worker: `apps/backend/src/services/email-inbox.worker.ts`
- WhatsApp worker: `apps/backend/src/services/whatsapp-bridge.worker.ts`
- Routes: `/api/inventory/inbound-orders`
- Mobile: `apps/mobile/app/inventory/inbound-orders.tsx`, Settings inbound card
- Branch overview: [ENTERPRISE_IM_BRANCH.md](./ENTERPRISE_IM_BRANCH.md)
