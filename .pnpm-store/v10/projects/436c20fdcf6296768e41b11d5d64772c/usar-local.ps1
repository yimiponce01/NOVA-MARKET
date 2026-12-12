$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root "backend\.env.local"
$target = Join-Path $root "backend\.env"
if (-not (Test-Path $source)) {
    throw "No existe backend\.env.local. Crea ese archivo copiando backend\.env.local.example y completa los datos."
}
Copy-Item -Path $source -Destination $target -Force
Write-Host "Perfil local activado en backend\.env. El .env de la raiz no fue modificado." -ForegroundColor Green
