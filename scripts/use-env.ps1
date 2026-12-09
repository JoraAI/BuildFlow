# Copy a BuildFlow env profile into the monorepo working tree (Windows).
# Secrets: %USERPROFILE%\secrets\buildflow\<profile>\  (or $env:BUILDFLOW_SECRETS_DIR)
# Usage:
#   .\scripts\use-env.ps1 saas
#   .\scripts\use-env.ps1 im-sreevijayasales
#   .\scripts\use-env.ps1 -List
param(
  [Parameter(Position = 0)]
  [string]$ProfileName,
  [switch]$List
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$SecretsRoot = if ($env:BUILDFLOW_SECRETS_DIR) {
  $env:BUILDFLOW_SECRETS_DIR
} else {
  Join-Path $env:USERPROFILE 'secrets\buildflow'
}

function Show-Usage {
  Write-Host @"
Usage: .\scripts\use-env.ps1 <profile>
       .\scripts\use-env.ps1 -List

Copies into:
  $RepoRoot\.env
  $RepoRoot\apps\backend\.env
  $RepoRoot\apps\mobile\.env   (only if mobile.env exists)

Profiles: $SecretsRoot\<profile>\
  Required: root.env, backend.env
  Optional: mobile.env
"@
}

if ($List) {
  if (-not (Test-Path $SecretsRoot)) {
    Write-Host "No profiles yet. Create: $SecretsRoot\<profile>\{root.env,backend.env}"
    exit 0
  }
  Get-ChildItem -Directory $SecretsRoot | ForEach-Object { $_.Name }
  exit 0
}

if ([string]::IsNullOrWhiteSpace($ProfileName)) {
  Show-Usage
  exit 1
}

if ($ProfileName -match '[\\/]' -or $ProfileName -match '\.\.') {
  Write-Error "Invalid profile name: $ProfileName"
  exit 1
}

$Src = Join-Path $SecretsRoot $ProfileName
if (-not (Test-Path -PathType Container $Src)) {
  Write-Error "Profile not found: $Src"
  Write-Host "hint: mkdir and copy root.env + backend.env (see scripts/ENV_PROFILES.md)"
  exit 1
}

$RootEnv = Join-Path $Src 'root.env'
$BackendEnv = Join-Path $Src 'backend.env'
$MobileEnv = Join-Path $Src 'mobile.env'

if (-not (Test-Path $RootEnv)) { Write-Error "Missing $RootEnv"; exit 1 }
if (-not (Test-Path $BackendEnv)) { Write-Error "Missing $BackendEnv"; exit 1 }

Copy-Item -Force $RootEnv (Join-Path $RepoRoot '.env')
Copy-Item -Force $BackendEnv (Join-Path $RepoRoot 'apps\backend\.env')
Write-Host "Applied profile: $ProfileName"
Write-Host "  -> $RepoRoot\.env"
Write-Host "  -> $RepoRoot\apps\backend\.env"

if (Test-Path $MobileEnv) {
  New-Item -ItemType Directory -Force -Path (Join-Path $RepoRoot 'apps\mobile') | Out-Null
  Copy-Item -Force $MobileEnv (Join-Path $RepoRoot 'apps\mobile\.env')
  Write-Host "  -> $RepoRoot\apps\mobile\.env"
} else {
  Write-Host '  (no mobile.env in profile — skipped apps\mobile\.env)'
}

Write-Host 'Restart backend and Expo so they reload env.'
