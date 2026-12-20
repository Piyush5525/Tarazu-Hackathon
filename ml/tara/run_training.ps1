# Reproducible end-to-end run: CUDA venv -> frozen baseline eval -> smoke -> full LoRA -> adapter eval. Log: ml/tara/out/run.log
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
New-Item -ItemType Directory -Force out | Out-Null
$log = "out/run.log"
function Step($m) { "[$(Get-Date -Format s)] $m" | Tee-Object -FilePath $log -Append }
if (-not (Test-Path .venv)) { Step "create venv"; python -m venv .venv }
$py = ".\.venv\Scripts\python.exe"
Step "install CUDA torch"; & $py -m pip install --quiet torch --index-url https://download.pytorch.org/whl/cu124 2>&1 | Tee-Object -FilePath $log -Append
Step "install requirements"; & $py -m pip install --quiet -r requirements.txt 2>&1 | Tee-Object -FilePath $log -Append
Step "cuda check"; & $py -c "import torch;print(torch.__version__, torch.cuda.is_available(), torch.cuda.get_device_name(0))" 2>&1 | Tee-Object -FilePath $log -Append
Step "smoke"; & $py train_lora.py --smoke --data data/train_mass.jsonl --out out/smoke 2>&1 | Tee-Object -FilePath $log -Append
Step "full train"; & $py train_lora.py --epochs 2 --data data/train_mass.jsonl --out out/lora 2>&1 | Tee-Object -FilePath $log -Append
Step "done training"
Step "eval baseline"; & $py eval_adapter.py 2>&1 | Tee-Object -FilePath $log -Append
Step "eval adapter"; & $py eval_adapter.py --adapter out/lora/adapter 2>&1 | Tee-Object -FilePath $log -Append
Step "ALL DONE"
