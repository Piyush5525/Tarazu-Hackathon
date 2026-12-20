"""Evaluate the base model vs. the LoRA adapter on data/heldout.jsonl and data/freehand.jsonl with the SAME prompt and metrics as scripts/eval-tara.ts.
Usage: python eval_adapter.py --adapter out/lora/adapter   (omit --adapter for the frozen baseline).  Writes out/eval-<name>.json"""
import argparse, json, pathlib, time, statistics, torch
from transformers import AutoModelForCausalLM, AutoTokenizer
ap = argparse.ArgumentParser(); ap.add_argument("--model", default="Qwen/Qwen3-1.7B"); ap.add_argument("--adapter"); a = ap.parse_args()
SYSTEM = pathlib.Path(__file__).with_name("system_prompt.txt").read_text(encoding="utf8")
tok = AutoTokenizer.from_pretrained(a.model); m = AutoModelForCausalLM.from_pretrained(a.model, torch_dtype=torch.bfloat16, device_map="auto")
if a.adapter:
    from peft import PeftModel; m = PeftModel.from_pretrained(m, a.adapter)
n = lambda s: (s or "").lower().strip()
res = {}
for name in ["heldout", "freehand", "freehand2"]:
    rows = [json.loads(l) for l in pathlib.Path(f"data/{name}.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    ok = ex = bad = 0; lat = []
    for r in rows:
        p = tok.apply_chat_template([{"role": "system", "content": SYSTEM}, {"role": "user", "content": r["text"]}], tokenize=False, add_generation_prompt=True, enable_thinking=False)
        x = tok(p, return_tensors="pt").to(m.device); t0 = time.time()
        y = m.generate(**x, max_new_tokens=200, do_sample=False); lat.append((time.time() - t0) * 1000)
        try:
            g = json.loads(tok.decode(y[0][x["input_ids"].shape[1]:], skip_special_tokens=True)); gold = r["gold"]
            ok += g["intent"] == gold["intent"]
            ex += g["intent"] == gold["intent"] and n(g.get("customerText")) == n(gold["customerText"]) and n(g.get("amountText")) == n(gold["amountText"]) and [(n(i["productText"]), n(i["quantityText"]), n(i["unit"])) for i in g["items"]] == [(n(i["productText"]), n(i["quantityText"]), n(i["unit"])) for i in gold["items"]]
        except Exception: bad += 1
    res[name] = {"count": len(rows), "intentAccuracyPct": round(100 * ok / len(rows), 1), "exactSlotMatchPct": round(100 * ex / len(rows), 1), "invalidJson": bad, "medianMs": round(statistics.median(lat))}
pathlib.Path("out").mkdir(exist_ok=True); pathlib.Path(f"out/eval-{'adapter' if a.adapter else 'base'}.json").write_text(json.dumps(res, indent=2)); print(json.dumps(res, indent=2))
