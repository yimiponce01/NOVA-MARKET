$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
docker compose --project-name nova-market-reports-test --env-file .env.test -f docker-compose.yml ps
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the isolated PostgreSQL test service.' }
