# BuildFlow env profiles

Switch root / backend / (optional) mobile env files without committing secrets.

## Layout (single store on Windows, visible from WSL)

**Windows (canonical):**

```text
C:\Users\vlaks\secrets\buildflow\
  saas\
    root.env                  → repo .env
    backend.env               → apps\backend\.env
    mobile.env                → apps\mobile\.env (optional)
  im-sreevijayasales\
    root.env
    backend.env
    mobile.env
  # later: erp-<company>\ …
```

**WSL:** `~/secrets/buildflow` should be a symlink to  
`/mnt/c/Users/vlaks/secrets/buildflow` so both OSes edit the same files.

Override with `BUILDFLOW_SECRETS_DIR` / `$env:BUILDFLOW_SECRETS_DIR` if needed.

## Naming

| Profile | Use |
|---------|-----|
| `saas` | Day-to-day SaaS on `main` |
| `im-<company>` | Enterprise Inventory (e.g. `im-sreevijayasales`; optional `mobile.env`: `EXPO_PUBLIC_ENTERPRISE_IM=1`, `EXPO_PUBLIC_APP_VARIANT=inventory`) |
| `erp-<company>` | Enterprise construction ERP (future) |

## Switch

**WSL / macOS / Linux**

```bash
./scripts/use-env.sh saas
./scripts/use-env.sh im-sreevijayasales
./scripts/use-env.sh --list
```

**Windows PowerShell** (from the repo root)

```powershell
.\scripts\use-env.ps1 saas
.\scripts\use-env.ps1 im-sreevijayasales
.\scripts\use-env.ps1 -List
```

Then **restart** the backend and Expo.

Do **not** point `apps/backend/.env.test` at Neon — leave it on the local test DB.

`apps/backend` `pnpm run build`, `lint`, and `typecheck` set `NODE_OPTIONS='--max-old-space-size=4096'` in `package.json` to avoid OOM on large trees (especially WSL).

## One-time: seed `saas`

```bash
# WSL — if profiles are not set up yet
mkdir -p /mnt/c/Users/vlaks/secrets/buildflow/saas
cp .env              /mnt/c/Users/vlaks/secrets/buildflow/saas/root.env
cp apps/backend/.env /mnt/c/Users/vlaks/secrets/buildflow/saas/backend.env
ln -sfn /mnt/c/Users/vlaks/secrets/buildflow "$HOME/secrets/buildflow"
```

Or in PowerShell:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\secrets\buildflow\saas"
Copy-Item .\.env "$env:USERPROFILE\secrets\buildflow\saas\root.env"
Copy-Item .\apps\backend\.env "$env:USERPROFILE\secrets\buildflow\saas\backend.env"
```

## New enterprise profile

```bash
cp -r /mnt/c/Users/vlaks/secrets/buildflow/saas \
      /mnt/c/Users/vlaks/secrets/buildflow/im-sreevijayasales
# Edit im-sreevijayasales — must differ from saas:
#   DATABASE_URL (separate Neon), JWT_* secrets,
#   APP_PUBLIC_URL, CORS_ORIGIN, EXPO_PUBLIC_API_URL
```

## Sree Vijaya — full item master + prices (`im-sreevijayasales`)

Inputs stay under Windows Downloads (not committed): Astral PDF + `astral_remaining_verification_queue.csv`.

```bash
~/.grok/venvs/office/bin/python scripts/import-sreevijaya-price-list-pdf.py \
  "/mnt/c/Users/vlaks/Downloads/All Product Price List as on 26.06.26.pdf"
~/.grok/venvs/office/bin/python scripts/merge-sreevijaya-astral-price-queue.py
./scripts/use-env.sh im-sreevijayasales
cd apps/backend && pnpm db:sync-sreevijaya-catalog
```

`sync-sreevijaya-catalog` batch-updates existing SKUs, `createMany`s missing rows, and flushes Redis resource-list cache when reachable. Use `pnpm db:seed-sreevijaya` only when opening stock or company bootstrap is needed.

### Fresh Neon project (empty database)

Enterprise IM migration folders are dated so `prisma migrate deploy` alone can fail on a blank DB. After updating `DATABASE_URL` in the profile:

```bash
./scripts/use-env.sh im-sreevijayasales
cd apps/backend
unset DATABASE_URL
pnpm exec prisma db execute --file prisma/migrations/20261209160000_im_baseline/migration.sql
pnpm exec prisma migrate resolve --applied 20261209160000_im_baseline
pnpm exec tsx prisma/migrate-deploy-reachable.ts
```

Then seed or sync catalog as needed. Update **Render** `DATABASE_URL` to match the profile when switching Neon projects.

## After editing env in the working tree

Copy back into the profile so the next switch does not overwrite your edits:

```bash
cp .env              ~/secrets/buildflow/im-sreevijayasales/root.env
cp apps/backend/.env ~/secrets/buildflow/im-sreevijayasales/backend.env
```
