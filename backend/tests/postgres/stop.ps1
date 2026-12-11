$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
docker compose --project-name nova-market-reports-test --env-file .env.test -f docker-compose.yml stop postgres
if ($LASTEXITCODE -ne 0) { throw 'Could not stop the isolated PostgreSQL test service.' }
Write-Host 'Stopped only nova-market-reports-test. Its test-only volume was retained.'
