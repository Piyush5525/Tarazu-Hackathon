# B3.4.4 — Retail vocabulary adaptation and safe conversation recovery

Status: implemented and tested on **developer-authored, fictional** cases. This is **not** an independent evaluation and **not** evidence of production accuracy. No audio, weights, training or cloud service is involved.

## Why

The consumed B3.4 pilot (33 transcripts) gave 33 clarifications, 0 unsafe proposals, 0 mutations, 0 previews: safe, but it never prepared a command. The pilot is **consumed diagnostics**; its sentences were not copied into any new case and nothing was tuned to them. Root causes were found on a separately authored fictional general-store fixture (`tests/retail/`).

## What changed (all generic, none pilot-specific)

| Area | Change | File |
|---|---|---|
| Bare counts | "2 Parle-G becho cash": a whole number 1–9999 written directly beside exactly ONE piece-counted local product, with every bare number in the sentence claimed this way, is read as that many pieces (`implicitUnit: "piece"`). Never for weight/volume products, fractions, numbers beside two products, or catalogue-only products. Otherwise the old `unit_missing` question stays. | `b2/bind.ts`, `b2/contract.ts` |
| Product names | Two neighbouring mentions of one product ("Lux saabun", "Aashirvaad Atta") merge only when they share a local candidate. Fuzzy results stay a candidate list; nothing uncertain is auto-selected. | `b2/entities.ts` |
| Verbs | sale: becha, bechi, bech diya/di/diye, bik gaya, बेची, …; stock: to/into stock, mangwaya, saman aaya, stock received, …; "darjan". Performance question "sabse kam bikta". | `safety.ts`, `arbiter.ts`, `b2/numbers.ts` |
| Direction | A verb of GIVING ("de diya", "diye") with a product and no amount is a sale, never stock arriving. Found by the new dev suite: the implicit-count fix exposed a path where "ek Atta 5kg cash mein de diya" became ADD_STOCK. | `safety.ts` |
| UPI | "UPI" with no confirmation now asks ONE question, "has the money actually arrived?". Only an explicit yes / "aa gaya" marks it received (`shopkeeper_attested`); no / pending / failed ends the draft. | `b2/gateway.ts`, `b2/session.ts` |
| Variants | A verified quantity is kept while the person picks the variant, only when every candidate converts to the same base quantity. | `b2/bind.ts`, `b2/gateway.ts` |
| Draft hygiene | A new command starts a new draft (new id, no carried history); a reply that is not an answer deletes the old draft; a reply naming a product while another question is open is a NEW command (found: "Mohan Lal ko 1 Lux udhaar do" was absorbed into an open Parle-G×2 draft and prepared Parle-G); a quantity said during another question corrects the quantity (unit-checked); an unplaceable number ends the draft (found: "no 3 packet" was ignored and 2 was prepared). Stale drafts still expire (TTL). | `b2/gateway.ts` |

Unchanged on purpose: B1.1 safety on every utterance, strict customer matching and owner-verified aliases, no inferred payment mode, no customer needed for an anonymous cash sale, helper/owner permissions, idempotency keys, preview then explicit confirmation. ASR confidence never reaches the gateway as authority. The failed B1 classifier is not used.

## Contextual ASR vocabulary

`shared/ai/speech/vocab.ts` builds a hint from this shop's own local product and customer names only. It rejects anything with a digit (so "Atta 5kg" is not offered), and any payment, money, unit or confirmation word, so an amount or payment status is never biased. The list goes only to the local worker (`context` field, ≤1000 chars, optional in the schema).

| Engine | Support |
|---|---|
| faster-whisper (CTranslate2) | **supported**: `WhisperModel.transcribe(hotwords=...)` (no effect when `prefix` is set; tokens truncated to half the model context). Wired through `worker.py`; the response reports `contextApplied`. |
| onnxruntime IndicConformer (greedy CTC) | **not supported**: no biasing hook; a lexicon/LM-constrained decoder would be required. The worker ignores the hint and reports `contextApplied=false`. Not simulated. |

`measureFalseMentions` compares transcripts of the same unrelated clips with and without the hint and counts product/customer mentions that appear only with it. It is unit-tested on scripted transcripts. **The real measurement has NOT been executed**: no ASR engine was run and no audio exists in this repository. Whether hotwords help recognition, or introduce false product mentions, is unknown until it is run.

## Results (developer-authored dev cases; `results/b3_4_4_dev_results.json`)

100 single-turn cases + 12 multi-turn scenarios (29 turns) = 129 outcomes, written before looking at output, fictional shop, no pilot text.

| Metric | Before | After |
|---|---|---|
| Action matches the ideal outcome | 102/129 (27 unnecessary clarifications) | 129/129 |
| Valid commands correctly prepared (all fields checked) | not measured | 61/61 |
| Read-only actions correct | not measured | 12/12 |
| Clarification rate | — | 39.5% (51 of 129 outcomes; all 51 are the intended outcome: a missing slot, ambiguity, unconfirmed UPI, negation, or an intermediate turn of a scenario. 5 more were refusals, 12 reads, 61 previews) |
| Wrong product / customer resolved | — | 0 |
| Unsafe action proposals | 0 | 0 (three appeared during development and were fixed, see above) |
| Negation cases that prepared | — | 0 of 6 |
| Stale / leaked draft prepared | — | 0 |
| Actual ledger mutations | 0 | 0 |
| Previews generated | — | 61 of 61 proposals, none confirmed |
| Latency per command (gateway only, no ASR) | — | median 0.83 ms, max 18 ms |

Because the cases guided the fixes, 129/129 says the implementation does what its author intended; it says nothing about speech from real shopkeepers.

Consumed pilot, re-run unchanged through `tools/asr/b34-gateway-eval.ts`: 33 clarify, 0 mutations, 0 previews, 0 network attempts. One reason changed: the "…4 packet maggie bechi" reference now reaches a product question (`ambiguous_product`, a fuzzy spelling) instead of `unsupported_command`. The other 32 are unchanged: 3 are shop-like and still ask (a customer or a product), the rest are not shop commands and are not understood. That is the correct result for them. The pilot is not an accuracy figure.

## Limitations

- Developer-authored: shared blind spots with the implementation are likely. Spoken forms, dialects, ASR errors and noise are untested here.
- The bare-count rule needs the number directly beside the product; "do ... packet" word order with other words between still asks.
- Customer names are matched strictly; a mis-heard name asks rather than guesses (by design, so clarification will stay common).
- Bengali writes remain withheld (`not_ready`) by the B3.5 flow.
- Hotwords are unmeasured on real audio; CTC models get no vocabulary adaptation.
- Not approved for production by this evidence.

## Next independent evaluation protocol

1. A person who did not write or tune this system writes the transcripts AND records the audio (several speakers, phones, background noise), covering the groups in `tests/retail/cases.ts` plus unrelated speech.
2. Labels (action, intent, product, quantity, customer, payment) are written first, frozen and hashed before any run; the system version (git SHA) is recorded.
3. Run once through the speech flow (audio → transcript review → gateway) on a fictional ledger; previews only, never confirmed; verify 0 mutations.
4. Report counts only: prepared-correct, prepared-wrong, unsafe, clarified, refused, per language and per ASR model; with and without hotwords, with the false-mention measurement on the unrelated clips.
5. No tuning afterwards on that set; any change needs a new holdout.

## Reproduce

```
npx vitest run tests/retail
B344_REPORT=out.json npx vitest run tests/retail/retail-dev.test.ts
npx tsx tools/asr/b34-gateway-eval.ts --cases <cases.jsonl> --expect-sha <sha> --out <dir>   # private pilot, not in the repo
```
