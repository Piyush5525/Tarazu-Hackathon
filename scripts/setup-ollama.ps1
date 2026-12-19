# One-time Tara Local setup (Windows PowerShell). Needs internet ONCE; afterwards everything runs offline.
# Downloads: Ollama installer (~1 GB) and qwen3:1.7b weights (~1.4 GB, Q4_K_M). Nothing is stored in Git.
param([string]$Model = "qwen3:1.7b")
$ErrorActionPreference = "Stop"
$exe = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
if (-not (Test-Path $exe)) {
  $cmd = Get-Command ollama -ErrorAction SilentlyContinue
  if ($cmd) { $exe = $cmd.Source }
}
if (-not (Test-Path $exe)) {
  Write-Host "Installing Ollama with winget..."
  winget install -e --id Ollama.Ollama --accept-package-agreements --accept-source-agreements --silent
  $exe = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
}
& $exe --version
$have = & $exe list
if ($have -notmatch [regex]::Escape($Model)) { & $exe pull $Model } else { Write-Host "$Model already present, skipping download." }
& $exe list
Write-Host "Ollama listens on 127.0.0.1:11434 only (default). Do not set OLLAMA_HOST to 0.0.0.0."
