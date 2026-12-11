$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$securePassword = Read-Host 'Contraseña para admin123@gmail.com' -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $env:LOGIN_DEMO_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  node scripts/seed-login-demo.js
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar la cuenta demo.' }
} finally {
  Remove-Item Env:LOGIN_DEMO_PASSWORD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
}
