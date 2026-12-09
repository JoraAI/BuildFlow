# BuildFlow env profiles

Switch root / backend / (optional) mobile env files without committing secrets.

## Layout (outside the repo)

```text
~/secrets/buildflow/          # or $BUILDFLOW_SECRETS_DIR
  saas/
    root.env                  # → repo .env
    backend.env               # → apps/backend/.env
    mobile.env                # → apps/mobile/.env (optional)
  im-sreevijayasales/
    root.env
    backend.env
    mobile.env
  # later:
  # erp-<company>/ …
```

## Naming

| Profile | Use |
|---------|-----|
| `saas` | Day-to-day SaaS on `main` |
| `im-<company>` | Enterprise Inventory (e.g. `im-sreevijayasales`) |
| `erp-<company>` | Enterprise construction ERP (future) |

Add a new company by copying a profile folder and editing URLs/secrets — no script change required.

## One-time: seed `saas` from your current files

```bash
mkdir -p ~/secrets/buildflow/saas
cp /path/to/BuildFlow/.env              ~/secrets/buildflow/saas/root.env
cp /path/to/BuildFlow/apps/backend/.env ~/secrets/buildflow/saas/backend.env
# if you use it:
# cp /path/to/BuildFlow/apps/mobile/.env ~/secrets/buildflow/saas/mobile.env
```

## New enterprise profile

```bash
cp -r ~/secrets/buildflow/saas ~/secrets/buildflow/im-sreevijayasales
# Edit im-sreevijayasales/*.env — at least:
#   DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET,
#   APP_PUBLIC_URL, CORS_ORIGIN, EXPO_PUBLIC_API_URL
# Optional: S3/R2 bucket keys if images must not mix with SaaS
```

## Switch after `git checkout`

```bash
git checkout main
./scripts/use-env.sh saas

git checkout enterprise/im-sreevijayasales
./scripts/use-env.sh im-sreevijayasales

./scripts/use-env.sh --list
```

Then **restart** the backend and Expo.

Do **not** point `apps/backend/.env.test` at Neon — leave it on the local test DB.

## After editing env in the working tree

Copy changes back into the profile folder so the next `./scripts/use-env.sh` does not overwrite them:

```bash
cp .env              ~/secrets/buildflow/im-sreevijayasales/root.env
cp apps/backend/.env ~/secrets/buildflow/im-sreevijayasales/backend.env
```
