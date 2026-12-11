$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$envFile = Join-Path $PSScriptRoot '.env.test'
if (-not (Test-Path -LiteralPath $envFile)) {
  $bytes = New-Object byte[] 32
  $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $random.GetBytes($bytes) } finally { $random.Dispose() }
  $password = [BitConverter]::ToString($bytes).Replace('-', '')
  [System.IO.File]::WriteAllText($envFile, "POSTGRES_TEST_PASSWORD=$password`n", [System.Text.UTF8Encoding]::new($false))
  Write-Host 'Created a unique test-only PostgreSQL credential in .env.test.'
}

docker compose --project-name nova-market-reports-test --env-file .env.test -f docker-compose.yml up -d --wait --wait-timeout 120
if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated PostgreSQL test service.' }
docker compose --project-name nova-market-reports-test --env-file .env.test -f docker-compose.yml ps
