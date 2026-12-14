$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$envFile = Join-Path $PSScriptRoot '.env.test'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Run tests/postgres/start.ps1 first.' }

$line = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^POSTGRES_TEST_PASSWORD=' } | Select-Object -First 1
if (-not $line) { throw 'The test-only PostgreSQL password is missing.' }
$password = $line.Substring('POSTGRES_TEST_PASSWORD='.Length)
$encodedPassword = [System.Uri]::EscapeDataString($password)
$previousDatabaseUrl = $env:DATABASE_URL
try {
  $env:DATABASE_URL = "postgresql://nova_market_test_user:$encodedPassword@127.0.0.1:55432/nova_market_test"
  node tests/postgres/validate-reports.mjs
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL report validation failed.' }
  node tests/postgres/validate-products.mjs
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL product validation failed.' }
  node tests/postgres/validate-sale-idempotency.mjs
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL sale idempotency validation failed.' }
  node tests/postgres/validate-birthday-concurrency.mjs
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL birthday concurrency validation failed.' }
} finally {
  if ($null -eq $previousDatabaseUrl) { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
  else { $env:DATABASE_URL = $previousDatabaseUrl }
}
