$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root "backend\.env.supabase"
$target = Join-Path $root "backend\.env"
if (-not (Test-Path $source)) {
    throw "No existe backend\.env.supabase. Crea ese archivo copiando backend\.env.supabase.example y completa los datos."
}
Copy-Item -Path $source -Destination $target -Force
Write-Host "Perfil Supabase activado en backend\.env. El .env de la raiz no fue modificado." -ForegroundColor Green
