# Runs the PostgreSQL validators ONLY against the isolated test database
# 127.0.0.1:55432/nova_market_test. It never loads backend/.env (whose DB_TARGET
# may point at the main database) and aborts before any validator if the
# preflight cannot confirm that exact target.
param([string[]]$Only)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$envFile = Join-Path $PSScriptRoot '.env.test'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Run tests/postgres/start.ps1 first.' }

$line = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^POSTGRES_TEST_PASSWORD=' } | Select-Object -First 1
if (-not $line) { throw 'The test-only PostgreSQL password is missing.' }
$password = $line.Substring('POSTGRES_TEST_PASSWORD='.Length)
$encodedPassword = [System.Uri]::EscapeDataString($password)

$validators = [ordered]@{
  'validate-reports.mjs'               = 'PostgreSQL report validation failed.'
  'validate-products.mjs'              = 'PostgreSQL product validation failed.'
  'validate-sale-idempotency.mjs'      = 'PostgreSQL sale idempotency validation failed.'
  'validate-birthday-concurrency.mjs'  = 'PostgreSQL birthday concurrency validation failed.'
  'validate-business-time.mjs'         = 'PostgreSQL business time and pool validation failed.'
  'validate-migrations.mjs'            = 'PostgreSQL migrator, security and index validation failed.'
  'validate-analytics-migrations.mjs'  = 'PostgreSQL DEMO batch and loyalty migration validation failed.'
  'validate-demo-analytics.mjs'        = 'PostgreSQL DEMO generator and analytics validation failed.'
  'validate-loyalty-milestones.mjs'    = 'PostgreSQL loyalty milestone validation failed.'
  'validate-sale-deletion.mjs'         = 'PostgreSQL sale deletion validation failed.'
}
if ($Only) {
  foreach ($name in $Only) { if (-not $validators.Contains($name)) { throw "Unknown validator: $name" } }
}

# Isolated environment: no .env file is loaded (DOTENV_CONFIG_PATH points to a file
# that must not exist), no DB_* variable survives, and the app pool can only use
# DATABASE_URL (DB_TARGET=supabase, without SSL on loopback).
$isolated = @{
  DATABASE_URL       = "postgresql://nova_market_test_user:$encodedPassword@127.0.0.1:55432/nova_market_test"
  DB_TARGET          = 'supabase'
  DATABASE_SSL       = 'false'
  NODE_ENV           = 'test'
  DOTENV_CONFIG_PATH = 'tests/postgres/.env.isolated-none'
}
$cleared = @('DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DATABASE_SSL_CA_PATH')
if (Test-Path -LiteralPath $isolated.DOTENV_CONFIG_PATH) { throw "$($isolated.DOTENV_CONFIG_PATH) must not exist." }

$previous = @{}
foreach ($name in @($isolated.Keys) + $cleared) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
try {
  foreach ($name in $isolated.Keys) { [Environment]::SetEnvironmentVariable($name, $isolated[$name], 'Process') }
  foreach ($name in $cleared) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }

  $ErrorActionPreference = 'Continue'
  node tests/postgres/preflight-test-target.mjs
  $preflightExit = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($preflightExit -ne 0) { throw 'Preflight failed: the test database target is not confirmed. No validator was run.' }

  foreach ($validator in $validators.Keys) {
    if ($Only -and ($Only -notcontains $validator)) { continue }
    # Windows PowerShell 5.1 turns node's stderr (e.g. a DeprecationWarning) into a
    # terminating error when output is redirected, killing the validator before its
    # cleanup runs. The result is decided only by the exit code.
    $ErrorActionPreference = 'Continue'
    node "tests/postgres/$validator"
    $exitCode = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($exitCode -ne 0) { throw $validators[$validator] }
  }
} finally {
  foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
