# Enterprise IM — SreeVijayaSales

Long-lived branch: `enterprise/im-sreevijayasales`.

## Rules

- **Never merge this branch into `main`.** SaaS BuildFlow stays on `main`.
- Feature work: branch off `enterprise/im-sreevijayasales`, open PRs back into it.
- SaaS bugfixes that this customer still needs: land on `main` first, then cherry-pick here if relevant.
- Do not merge whole `main` into this branch once the schema or product cut diverge.

## Scope

- Inventory Management (IM) only for **SreeVijayaSales**.
- Construction ERP surfaces may be removed or hard-disabled on this branch in later commits.
- A future enterprise ERP customer uses a **different** branch (e.g. `enterprise/erp-<customer>`), created from `main`, not from this branch.

## Local env profile

```bash
./scripts/use-env.sh im-sreevijayasales
# Windows PowerShell: .\scripts\use-env.ps1 im-sreevijayasales
```

Profile folder (outside git, shared with Windows):  
`C:\Users\vlaks\secrets\buildflow\im-sreevijayasales\`  
(WSL: `~/secrets/buildflow` → `/mnt/c/Users/vlaks/secrets/buildflow`)

See [scripts/ENV_PROFILES.md](../scripts/ENV_PROFILES.md). SaaS: `./scripts/use-env.sh saas`.

## Infra (to fill in)

Separate from SaaS — do not reuse `main` Neon / host secrets:

| Item | Value |
|------|--------|
| Neon / Postgres `DATABASE_URL` | _pending_ |
| Backend host URL | _pending_ |
| Mobile / web host | _pending_ |
| `APP_PUBLIC_URL` | _pending_ |
| Auth / JWT secrets | _pending_ |
| Object storage (if any) | _pending_ |

No secrets in git. Put them in the deploy environment only.
