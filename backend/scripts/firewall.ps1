# Opens ONE inbound port (default 3443) on the Private network profile, to the local subnet only. Run PowerShell as Administrator.
# Remove later with:  .\backend\scripts\firewall.ps1 -Remove
param([int]$Port = 3443, [switch]$Remove)
$name = "Tarazu shop server $Port"
if ($Remove) { Remove-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue; Write-Host "Removed '$name'"; exit }
New-NetFirewallRule -DisplayName $name -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private -RemoteAddress LocalSubnet | Out-Null
Write-Host "Allowed TCP $Port from the local subnet on Private networks. Never expose 11434 (Ollama): it stays on 127.0.0.1."
