# Tara Local: model customisation workspace

**What is deployed today:** the *pretrained* `qwen3:1.7b` (Q4_K_M, via Ollama) **prompted** with `system_prompt.txt` and a constrained JSON schema.
Nothing here has been fine-tuned by us. No adapter exists yet. A trained adapter only counts after `train_lora.py` has really run and `eval_adapter.py` beats the baseline.

| Piece | File | Status |
|---|---|---|
| Dataset generator (seeded, deduped, split by entity set) | `gen_data.py` | run: 699 train / 137 held-out, synthetic only |
| Hand-written paraphrases | `data/freehand.jsonl` | 30 rows, hand-written |
| Prompted base model | `../../backend/src/tara-model.ts` | running, measured (see `ml/tara/results/tara-eval-*.json`) |
| LoRA training (PEFT, assistant-only labels) | `train_lora.py` | **written, not run** |
| Adapter evaluation | `eval_adapter.py` | **written, not run** |

## Missing for a real training run
~3.4 GB of `Qwen/Qwen3-1.7B` weights from Hugging Face, ~2.5 GB CUDA PyTorch, a Python venv. GPU: RTX 4060 8 GB is enough for bf16 LoRA r=16 at batch 4.

```powershell
cd ml\tara
python -m venv .venv; .\.venv\Scripts\Activate.ps1
pip install torch --index-url https://download.pytorch.org/whl/cu124
pip install -r requirements.txt
python gen_data.py
python eval_adapter.py                 # frozen baseline
python train_lora.py --smoke           # 20 steps
python train_lora.py --epochs 3        # add --resume to continue after interruption
python eval_adapter.py --adapter out\lora\adapter
```
Deploying a tuned model: merge (`peft` `merge_and_unload`), convert with llama.cpp `convert_hf_to_gguf.py`, quantise, `ollama create`, then re-run `npx tsx ml/tara/tools/eval-tara.ts freehand` on the **deployed** artifact. Do not train an Ollama blob. Weights and datasets stay out of Git.

## Limits to state honestly
* The held-out set is template-generated; `heldout` rules numbers are **contaminated** because rules were fixed after inspecting its failures. Use `freehand` for an unbiased look.
* No real shop speech, no consented phrases yet. Add them (anonymised, with provenance) before claiming real-world accuracy.
