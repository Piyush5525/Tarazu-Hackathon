# B3.4.6 — Final speech safety hardening and gateway freeze

Starting point: commit `7940b69` (B3.4.4). Everything below is developer-authored and offline. **No real audio was transcribed, no model was run, nothing here is production-approved.**

## 1. The failed contextual-decoding experiment (B3.4.5, Colab, real audio)

Hotwords supplied to the specialised Hinglish faster-whisper models:

| Model | Baseline WER | With hotwords |
|---|---|---|
| Hinglish Tiny INT8 | 46.067% | 103.371% |
| Hinglish Base INT8 | 40.449% | 878.652% (retail hotwords: 3400%) |

Outputs were unrelated, lost entities and fell into repetition loops. The result is recorded in code (`CONTEXT_FAILURES` in `shared/ai/speech/context-policy.ts`). I did not run or reproduce this experiment; the figures are as reported to me.

The B3.4.4 vocabulary builder (`vocab.ts`) is a **different, newer and still unevaluated** implementation: it was never run on audio, so nothing supports using it. It is therefore not used by default anywhere.

## 2. Contextual biasing: off by default (Phase 1)

- `resolveBiasingContext` returns no hint unless code passes `{ mode: "experimental_development", acknowledgeUnvalidated: true }`. `VALIDATED_CONTEXT_CONFIGS` is empty, so no model/runtime pair is cleared (both Hinglish models, Whisper in general, and CTC alike).
- Three independent gates: (1) the policy above; (2) `LocalWorkerProvider` forwards a hint only if built with `experimentalContext: true` (default off; the engine option alone does nothing); (3) `tools/asr/worker.py` ignores it unless `TARAZU_ASR_EXPERIMENTAL_CONTEXT=1` is in its own environment, which the Node spawner does not pass through.
- Language-pack install/update and customer/product changes cannot enable it: nothing reads packs, manifests or the ledger to set a flag, and nothing builds a vocabulary automatically. Tested.
- `contextApplied` is still reported by the worker (false whenever no hint was used or the engine, e.g. CTC, has no hook). Even when enabled, the code and docs do not claim it is reliable; a fresh real-audio evaluation is required first.

## 3. Post-transcription matching (Phase 2) — `post-match.ts`

Recognition is never told the vocabulary. After recognition the transcript is read against the local ledger and three things stay separate:

- **raw**: the model's output, never modified (`Review.raw` = `heard`);
- **verified**: unique exact local name or owner-verified alias (informational; the gateway re-derives every resolution itself);
- **candidates**: fuzzy / several-match mentions with the options a person may pick; variants and pack sizes remain separate options ("Amul Butter 100g" vs "500g"). Public-catalogue-only hits are not options.

`SpeechCommandFlow.select()` returns corrected text only when a person picks an option, and only for one product/customer phrase. It refuses ambiguous phrases and phrases containing digits, so quantities, amounts, negation and payment words cannot be rewritten. The person reads and submits the corrected text, which goes through `TaraGateway.handle` like typed text. Submitting the raw fuzzy text still never auto-selects (the gateway asks).

## 4. Transcript quality policy (Phase 3) — `pathology.ts`, `flow.ts`

A transcript needs a correction (or a new recording) before it can be submitted when it has: a repeated word (4+) or phrase (3x), a very low unique-word ratio, a long character run, more than 60 words or 400 characters, more than 7 words per second of audio (10+ words), no words, more than 20% of letters outside the scripts expected for the language (Latin/Devanagari for hi/hinglish, Latin for en, Latin/Bengali for bn), or a recognizer mean log-probability below -1.0 (Whisper's own failure heuristic). Submitting it unchanged throws `correction_required` (the review stays usable); a "correction" that is itself a loop is also refused. A good recognizer score never approves anything.

Thresholds are conventional and were **not tuned on any recording or on the consumed 11/33-item pilot**. Checks of the 129 developer-authored commands and scenario turns: **0 false rejections** (these are typed, plausible commands, so this says little about real ASR output).

**What this cannot do:** it cannot detect a dropped "mat"/"nahi", a wrong number that is still a number, a wrong but valid product name, or any fluent but wrong transcript. Those remain the job of transcript review by the person, B1.1/B2 safety, previews and explicit confirmation. A detected negation raises `negation_heard`; an absent one cannot be noticed.

## 5. Financial and conversational safety (Phase 4)

UPI "payment received" is now bound to the exact draft it was asked about (`upiBind`: intent, customer, products, quantities, amount). A yes after the draft changed, was replaced, expired or was already used prepares nothing; a quantity change in the same breath re-asks. It remains the shopkeeper's statement (`shopkeeper_attested`, `bankVerified:false`) and only produces a *proposal*: preview hash, idempotency key and explicit confirmation are unchanged, and a transcript review confirmation confirms nothing financial. Quantity corrections, draft isolation/expiry, transaction direction, permissions and previews are covered by `tests/retail/*` and `tests/b2`, `tests/speech` (all passing).

## 6. Runtime verification (Phase 5)

| Provider | Does it run a model? |
|---|---|
| `LocalWorkerProvider` + `tools/asr/worker.py` (faster-whisper, onnxruntime CTC) | The only real inference path. **Not executed here**: `faster_whisper` and `onnxruntime` are not installed in this environment and no licence-reviewed model assets are present (`tools/asr/models` is absent). Opt-in tests `tests/speech/real/*` (`B3_REAL_ASR=1`) exist and were skipped. |
| `tests/speech/fake-worker.mjs`, `mock-provider`, `make_synthetic_ctc.py` | Scripted doubles / synthetic weights. They prove process handling and wiring, not recognition. No WER or accuracy comes from them. |
| Android runtime | Proposed only (see `B3_6_1_ANDROID_DEPLOYMENT_ASSESSMENT.md`); not implemented or run. |
| Cloud speech | Fail-closed policy; not used. |
| The B3.4.5 Colab runs | Real inference, outside this repository; the only real-audio numbers available, and they concern contextual decoding. |

Real local inference status: **pending**.

## 7. Tests added/changed

`tests/retail/context-policy.test.ts` (default off, explicit enablement, provider and worker gate through a real child process, pack/catalogue updates, pathology shapes, UPI binding and leakage), `tests/retail/quality-policy.test.ts` (false rejection, script, score, empty transcripts, post-match selection safety, dropped-negation limit, direction, offline, zero mutations). One change to an existing test: the B3.5 flow test double reported 1 s of audio for 10-word sentences; it now reports 4 s (the double's timing was fictional).

Full suite: see the commit report. Typecheck and build clean.

## 8. Remaining limitations

No real-audio result for any of this; thresholds unvalidated on real ASR output; hotwords remain experimental and unevaluated; CTC models cannot be biased; Bengali writes withheld; deterministic checks catch failure shapes, not misrecognition in general.

## 9. Freeze and independent evaluation protocol

The gateway is frozen at the commit that contains this file; any later change to the files below invalidates a holdout run against it. Content fingerprints (SHA-256 of the working-tree bytes, first 16 hex; line endings on another checkout may differ, so the commit SHA is the authoritative freeze):

| File | SHA-256 |
|---|---|
| `shared/ai/tara/safety.ts` | `e9842cb9d91dc958` |
| `shared/ai/tara/arbiter.ts` | `a2d4b330d9365522` |
| `shared/ai/tara/b2/bind.ts` | `9e6247d614392c08` |
| `shared/ai/tara/b2/entities.ts` | `644d0ce562751cac` |
| `shared/ai/tara/b2/gateway.ts` | `0f02643d9061cba5` |
| `shared/ai/tara/b2/numbers.ts` | `39b4a3f3a33cac67` |
| `shared/ai/tara/b2/payment.ts` | `1c54b3fac674157f` |
| `shared/ai/tara/b2/session.ts` | `c5fffe1e65dd6e6a` |
| `shared/ai/speech/flow.ts` | `0b8f0c773b9a8df8` |
| `shared/ai/speech/pathology.ts` | `4c5f5bc9ffe3938c` |
| `shared/ai/speech/post-match.ts` | `5def0d5422ae800c` |
| `shared/ai/speech/context-policy.ts` | `ef1efca7043a9e96` |
| `shared/ai/speech/vocab.ts` | `0e61ac66806f29ac` |

Protocol: (1) a person who did not build or tune this system writes the commands and records the audio on real phones (several speakers, noise, Hindi/English/Hinglish, plus unrelated speech); (2) labels (action, intent, product, quantity, customer, payment, negation) are written and hashed before any run; (3) record the git SHA, run once with hints OFF through audio → review (unedited, worst case, and edited) → gateway on a fictional ledger, previews only, 0 mutations; (4) report counts: prepared-correct, prepared-wrong, unsafe, clarified, refused, quality-check rejections and false rejections, per language and model; (5) only afterwards, a separate run with experimental hints on, to measure WER and false product mentions (`measureFalseMentions`); (6) no tuning on that set; any change needs a new holdout.
