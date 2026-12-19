"""Supervised LoRA fine-tune of the ORIGINAL Hugging Face checkpoint Qwen/Qwen3-1.7B for Tara's extraction task.
STATUS: written and reviewed, NOT RUN on this machine yet (needs ~3.4 GB weights + CUDA torch). See ml/tara/README.md.
Usage:  python train_lora.py --smoke            # 20 steps, proves the pipeline end to end
        python train_lora.py --epochs 3         # full run on data/train.jsonl; checkpoints every 100 steps; add --resume to continue
Targets are ONLY the assistant JSON (prompt tokens are masked with -100). Uses the model's own chat template, thinking disabled."""
import argparse, json, pathlib, sys
ap = argparse.ArgumentParser()
ap.add_argument("--model", default="Qwen/Qwen3-1.7B"); ap.add_argument("--data", default="data/train.jsonl"); ap.add_argument("--out", default="out/lora")
ap.add_argument("--epochs", type=float, default=3); ap.add_argument("--lr", type=float, default=2e-4); ap.add_argument("--smoke", action="store_true"); ap.add_argument("--resume", action="store_true")
ap.add_argument("--r", type=int, default=16); ap.add_argument("--bs", type=int, default=4); ap.add_argument("--maxlen", type=int, default=768)
a = ap.parse_args()
import torch
from datasets import Dataset
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainingArguments, DataCollatorForSeq2Seq

SYSTEM = pathlib.Path(__file__).with_name("system_prompt.txt").read_text(encoding="utf8")  # same instructions the app sends
tok = AutoTokenizer.from_pretrained(a.model)
rows = [json.loads(l) for l in pathlib.Path(a.data).read_text(encoding="utf8").splitlines() if l.strip()]
if a.smoke: rows = rows[:80]

def encode(r):
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": r["text"]}]
    prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    target = json.dumps(r["gold"], ensure_ascii=False) + tok.eos_token
    p, t = tok(prompt, add_special_tokens=False)["input_ids"], tok(target, add_special_tokens=False)["input_ids"]
    ids = (p + t)[: a.maxlen]; labels = ([-100] * len(p) + t)[: a.maxlen]
    return {"input_ids": ids, "attention_mask": [1] * len(ids), "labels": labels}

ds = Dataset.from_list(rows).map(encode, remove_columns=list(rows[0].keys()))
dtype = torch.bfloat16 if torch.cuda.is_available() and torch.cuda.is_bf16_supported() else torch.float16
model = AutoModelForCausalLM.from_pretrained(a.model, torch_dtype=dtype, device_map="auto")
model = get_peft_model(model, LoraConfig(r=a.r, lora_alpha=2 * a.r, lora_dropout=0.05, task_type="CAUSAL_LM", target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]))
model.print_trainable_parameters()
args = TrainingArguments(output_dir=a.out, per_device_train_batch_size=a.bs, gradient_accumulation_steps=2, learning_rate=a.lr, num_train_epochs=a.epochs,
    max_steps=20 if a.smoke else -1, logging_steps=5, save_steps=100, save_total_limit=2, bf16=dtype == torch.bfloat16, fp16=dtype == torch.float16, report_to=[], seed=7)
Trainer(model=model, args=args, train_dataset=ds, data_collator=DataCollatorForSeq2Seq(tok, padding=True, label_pad_token_id=-100)).train(resume_from_checkpoint=a.resume or None)
model.save_pretrained(a.out + "/adapter"); tok.save_pretrained(a.out + "/adapter")
print("adapter saved to", a.out + "/adapter", "(this is a TRAINED ADAPTER only after a real run; it is not deployed until evaluated)")
