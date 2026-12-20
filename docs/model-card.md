# Model card: Tara Local

- Model: `qwen3:1.7b` (Ollama digest 8f68893c685c, Q4_K_M, 1.4 GB), **pretrained, prompted only**. **No fine-tuning was run.** `ml/tara/` contains a LoRA training + eval workspace that is written but **not executed**.
- Role: extract intent and slots from one utterance into a strict JSON schema. It never computes totals, never writes, never sees ledger values.
- Safeguards: JSON schema + zod, intent allowlist, utterance guard (slot text must appear in what was said), entity resolution against the book, read-back confirmation, 0 unconfirmed writes by construction.
- Prompt: `tara-extract-v2`, tuned on 5 sentences from a smoke test.
- Runs on loopback only. No cloud calls.

## Evaluation (`ml/tara/results/tara-eval-*.json`, `ml/tara/tools/eval-tara.ts`)
| Set | n | Mode | Intent | Exact slots |
|---|---|---|---|---|
| held-out, synthetic | 137 | rules | 100% | 100% (**contaminated**: rules were fixed after seeing these failures) |
| | | model | 77.4% | 48.2% (15 guard-rejected, 0 invalid JSON) |
| | | hybrid | 100% | 100% (contaminated) |
| freehand, hand-written (unbiased) | 30 | rules | 86.7% | 70% |
| | | model | 70% | 43.3% |
| | | hybrid | 96.7% | 80% |

Latency (RTX 4060 laptop, GPU): warm median ≈ 260–330 ms, p95 ≈ 470–810 ms, cold load ≈ 4–5 s. Not measured on any phone or CPU-only machine.
Clarification recall is not reported: the held-out set has almost no clarification cases.
Limits: n=30 is small; data is synthetic or written by the authors; Bengali not evaluated.

## Scan a paper page (not a language model)
Text is read by Tesseract OCR (classic LSTM OCR, runs in the browser, offline, no network). Matching is rule-based. See [scan-accuracy.md](scan-accuracy.md).
