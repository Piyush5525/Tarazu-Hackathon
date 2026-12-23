# Isolated Python environment for the Tarazu ASR worker (desktop / shop machine)

Purpose: run the **real-inference smoke suite** (`tests/speech/real/smoke-suite.real.test.ts`) in a clean environment. This installs Python **packages** only. It downloads no model and no audio; the worker never downloads anything.

## Create (Windows PowerShell shown; Linux/macOS: `python3 -m venv .venv && . .venv/bin/activate`)
```
python -m venv C:\tarazu-asr-venv
C:\tarazu-asr-venv\Scripts\python.exe -m pip install -r tools\asr\env\requirements-desktop.txt
C:\tarazu-asr-venv\Scripts\python.exe -I tools\asr\env\check_env.py --strict
```
`requirements-desktop.lock.txt` is the full resolved set (`pip freeze`) for exact reproduction: `pip install -r tools/asr/env/requirements-desktop.lock.txt`. It records versions, not hashes.
Keep the venv **outside** the repository (it is large and git-ignored paths are not guaranteed). Point the tests at it with `B3_PYTHON=<venv python>`.

## What was actually exercised (2026-12-23, Windows 11, Python 3.12.10, x86-64 CPU, 16 logical cores)
| Check | Result |
|---|---|
| `pip install -r requirements-desktop.txt` into a fresh venv | succeeded; `check_env.py --strict` exit 0 |
| `faster_whisper.WhisperModel.transcribe` accepts `hotwords` and `initial_prompt`; `WhisperModel(...)` accepts `device, compute_type, cpu_threads, num_workers, local_files_only` | confirmed by signature inspection |
| Worker `hello` in that venv | `faster_whisper 1.2.1 / ctranslate2 4.9.4` and `ort_ctc (onnxruntime 1.30.0, numpy 2.3.5)` both report `available`, `offline:true`, `HF_HUB_OFFLINE=1`, no proxy, no token |
| `B3_REAL_ASR=1 npx vitest run tests/speech/real` with `B3_PYTHON` = that venv | 7 passed, 1 skipped (the Whisper/IndicConformer smoke test needs supplied assets) |
| The versions equal the ones recorded for the B3.1 Colab baseline (`faster-whisper 1.2.1`, `ctranslate2 4.9.4`) | yes |
| A real Whisper or IndicConformer model run | **NOT executed**: no licence-reviewed model files were supplied |

## Notes
* Transitive dependencies include network-capable libraries (`huggingface_hub`, `httpx`, `hf-xet`). The worker neutralises them (offline env, `local_files_only=True`, socket calls patched to raise, tested), but an auditor should know they are present.
* `onnxruntime` 1.32.0 exists on PyPI; the exercised pin is 1.30.0. Changing a pin means re-running the checks above.
* Python 3.10–3.12 only has been considered; 3.13 is untested.
* Licences of these packages are recorded in `B3_7_MODEL_LICENCE_REVIEW.md` (runtime packages section).
