# One-click start for the shop computer: builds if needed, makes certificates if missing, starts the server and prints the address for the phones.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
if (-not (Test-Path node_modules)) { npm install }
if (-not (Test-Path frontend/.next/BUILD_ID)) { npm run build }
if (-not (Test-Path certs/server.pem)) { npm run cert }
$port = if ($env:PORT) { $env:PORT } else { "3443" }
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169)\.' } | Select-Object -ExpandProperty IPAddress
Write-Host "`nOpen on each phone (same Wi-Fi / hotspot):" -ForegroundColor Green
foreach ($ip in $ips) { Write-Host "   https://$ip`:$port" }
Write-Host "First time on a phone: open https://<ip>:$port/ca.crt and install the certificate, then open the address above and tap Install.`n"
npm run serve
