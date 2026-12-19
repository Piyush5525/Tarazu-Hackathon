# Tarazu for kirana shops | Claude Code implementation brief

Work inside my existing clone of https://github.com/Piyush5525/Tarazu. You are the implementing engineer. Build, run, test, repair and document the working product in this repository. Start by inspecting the actual checkout. Give a short plan and continue into implementation in the same session. Do not stop at a specification, UI prototype, scaffold or simulated sync.

## 1. Product and proof

Keep the name Tarazu (तराज़ू) and Tara, its assistant. Adapt the existing jewellery ledger for Hack the Heights 2026, PS3, “The App That Works Without Internet”. A kirana owner and helper share a shop. Both must be able to sell, restock, give udhaar, receive payments and record corrections on separate inexpensive phones without internet or access to the laptop. Both must see the same reconciled book after connectivity returns. A person with limited English should understand what changed, who recorded it and which decisions still need attention.

Judges will disconnect BOTH phones, change the SAME customer's balance and the SAME stock item on both, then reconnect them. Support direct edits to absolute values as well as ordinary sales and payments. Preserve every original entry. Demonstrate research, design decisions, offline restart, automatic sync, conflict review and the final history. A separate desktop demo must prove real small language model inference with internet disabled. Deliver both capabilities.

## 2. Preflight and inputs

- Read applicable repo instructions, CLAUDE.md, TARAZU_MASTER_PROMPT.md, README.md, PROGRESS.md, ASSUMPTIONS.md, package manifests, lockfile, .env.example, docs, tests and source. The prior jewellery brief describes legacy behaviour. Apply this new product scope to PS3. Keep old tests and docs traceable. Flag actual instruction conflicts.
- Check git status and current branch. Preserve uncommitted work. Use a new local branch if appropriate. Never reset, wipe data, push, publish, purchase services or expose credentials. Keep demo and real data isolated. Do not overwrite this prompt.
- Detect OS, available RAM, CPU, GPU/VRAM where available, free space, Node/npm, Ollama, installed models and ports. Report versions, never secret values. Use Windows PowerShell-compatible commands. Respect package engine versions. Run baseline installation from the lockfile, typecheck, tests and production build. Record pre-existing errors separately.
- Write docs/ps3-audit.md with actual source paths, reuse/change/retire decisions, storage gaps and an offline dependency map. Capture before/after screenshots if tooling permits. Maintain docs/ps3-progress.md with completed work, failing tests, evidence and next action so later Claude sessions can resume.
- Default to Windows desktop, two Android Chrome phones, Hindi and English, INR, Asia/Kolkata, a laptop-hosted server and no paid services. Ask once for only missing external inputs that actually block a step. Continue independent work. Document one-time downloads and sizes before large installs. No cloud AI keys, SMS provider or paid database should be required.
- Inputs I may supply later include the organizer PDF, permission to download weights, two phones with browser versions, anonymized interviews, a product catalogue with units/prices/aliases, example Hinglish phrases and an optional HTTPS hosting target. The brief is self-contained. Use a clearly marked optional sample shop and synthetic tests until these are available. Keep normal new shops empty. Never present invented interviews, generated metrics or fixtures as field results.
- Check whether organizers permit reuse of pre-existing code. Prepare a disclosure listing original Tarazu work and hackathon additions. If rules are unavailable, mark eligibility unverified.

## 3. Preserve Tarazu's frontend and engineering

Verify these README-reported paths first. Adapt their current equivalents if changed.

| Existing area | Direction |
|---|---|
| Next.js, TypeScript, src/components/Shell.tsx | Retain navigation patterns, brand, typography, cream/gold theme, accessible controls and read-aloud affordances. Build phone-first screens and a larger owner view. |
| src/components/Tara.tsx, src/lib/tara.ts, voice.ts, ear.ts, i18n.ts | Retain Tara, language detection, mic, confirmation, help and offline commands. Replace jewellery vocabulary. Preserve existing language assets. Complete Hindi and English for the new flows, label incomplete translations. |
| src/lib/ledger, units, engine, analytics, crypto | Reuse tested integer arithmetic, history, verification and grounding where valid. Separate retail rules from jewellery semantics. |
| src/lib/store.ts | Keep Zustand for UI state. Use a durable local database for business records. |
| src/app/api/tara/route.ts | Implement a server-side local model adapter, strict schemas, role checks and offline fallbacks. Disable external AI by default. |
| My Book, Shop, Ledger, Agent Room, Day Seal | Adapt to counter, owner overview, history, conflict review and daily reconciliation. Preserve relevant explainability. |
| Three.js and demo routes | Lazy-load optional desktop visuals. Give phones a lightweight static alternative. Retire gold-specific charts, wedding, loan passport, carat and artisan flows from active navigation. |

Do not start a second disconnected app or rewrite in Kotlin. Inspect the previous role switch, seed state, browser keys and dual-signing logic. A confirmed ordinary sale must enter the local balance immediately. Waiting for another signature would block offline work. Keep explicit owner approval for disputed corrections. Legacy jewellery records must never be reinterpreted as retail stock. Use a separate versioned namespace. Preserve the original data and a recovery path.

## 4. Research and counter experience

Produce docs/field-research.md with a short Hindi/English consent script, interview sheet and usability test. Ask the owner and helper separately to show, with fictional information, their last credit sale, partial repayment, stock discrepancy, internet outage and day-end handover. Ask how they distinguish customers with identical names, who can correct mistakes and which words they use. Record anonymous observations, task times, errors, quote permission and design changes. Link each actual finding to a UI decision and retest. Without evidence, label it a hypothesis.

Build these connected workflows using the same database and domain commands throughout.

1. Owner creates a shop and pairs a helper through a short-lived single-use invitation. Show device name, role, last successful sync and offline readiness. Support an enrolled user reopening offline. Make first-time setup requirements clear.
2. Counter has four large labelled actions: बेचा / Sale, माल आया / Stock in, उधार दिया / Gave credit, पैसे मिले / Payment received. Show recent customers, favourite items, search, icons with words, Hindi numeric entry, 48px or larger touch targets, 360px layouts and non-colour status indicators. Avoid blocking loading screens. Test slow phones.
3. Inventory supports products, SKU, aliases, piece/packet/kg/litre, base units, rate, opening quantity, restock, sale, return, damaged stock, low-stock level, physical count and history. Distinguish packet sizes. Preserve historical rates when today's price changes.
4. Customer book supports local creation, disambiguation, opening dues, credit sale, standalone credit, partial/full repayment, statement and balance correction. A customer phone number is optional. State explicitly who owes whom. Show advances separately.
5. A mixed sale can include multiple items, partial payment and remaining udhaar. Preview quantity, amount paid and outstanding increase. Apply stock and credit exactly once in one transaction. Reversal links to its source and undoes all affected legs. Prevent double submission.
6. History filters by person, product, customer, date and status. Each entry shows actor, device, time, previous value, action, result and reason. Distinguish saved on this phone, synced, needs review and rejected. Give clear retry and recovery actions.
7. Owner sees sales, cash collected, new credit, collections against prior dues, outstanding amounts, low stock and open disputes. Avoid double-counting repayment as revenue. Helper can operate the counter and submit corrections. Restrict cost, profit, exports, permissions and final dispute decisions. Enforce access in server responses and offline data provisioned to the device.

## 5. Offline architecture

Use existing Next.js infrastructure. Prefer an installable PWA, IndexedDB via Dexie or equivalent, a service worker and a durable SQLite server database on the laptop with a compatible Node driver. Use a single persistent server process and documented writable data path. If targeting ephemeral hosting, choose persistent storage such as PostgreSQL. Explain any stack change.

- Bundle essential fonts, icons, dictionaries and scripts locally. Precache the production app shell and every essential offline route. Make deep links and hard reloads work without server rendering or network-only Next.js data requests. Test routes not previously opened. Never cache private API responses in a shared service worker cache. Handle cache upgrades without losing pending data.
- Provide an offline-readiness check for app assets, local shop data, permissions and available storage. Request persistent browser storage where supported. Surface quota errors before confirming a save. Provide owner-controlled backup and validated restore with duplicate protection. Warn that clearing site data or losing an unsynced phone can destroy local-only entries.
- Install and pair both phones on a stable trusted HTTPS origin before disconnecting. Desktop localhost does not establish a secure context on a phone over a plain HTTP LAN address. Provide exact tested Windows steps for a local HTTPS hostname or IP with matching certificate, trusted test-device setup, correct firewall scope and cleanup. Never disable certificate verification. Keep the same origin across restarts. Include a hosted HTTPS alternative if local setup is unavailable.
- During full isolation no operation should require a live session refresh, laptop API, Gemini, CDN, online speech service or remote timestamp. Distinguish internet availability from sync server reachability. If a remote server is chosen, keep local desktop inference on the laptop.

## 6. Ledger and synchronization contract

Use immutable events and rebuildable projections. Store money as integer paise, measured quantities as integer base units such as grams or millilitres, explicit conversion and rounding rules. Define positive dues as money the customer owes. Never use floating-point totals or an AI-generated number for posting.

Store a unique shop-scoped event ID, operation ID, device ID, actor ID, durable device sequence, entity IDs, event type, payload with line items and price snapshots, causal context, optional reference to corrected event, schema version and display time. Track delivery state separately. Capture per-entity observed versions or equivalent causal frontiers including pending local events. A device clock cannot establish causality.

1. Atomically save event, local projection, sequence and durable outbox entry in IndexedDB. Acknowledge success only after commit. A business operation with multiple legs must never appear partially.
2. Push batches to an authenticated shop-scoped API. Validate membership, actor, device, role, payload and dependencies. Enforce unique event and device-sequence constraints. A repeated ID with identical content is an acknowledged retry. Different content with the same ID must be quarantined. Preserve rejected local entries with reasons.
3. On the server, persist accepted operations and assign a monotonic per-shop sync cursor transactionally. Return individual acknowledgements. Pull all pages since the last committed cursor, deduplicate by event ID and commit projection and cursor together. Buffer missing dependencies. Do not skip unseen events by advancing the pull cursor from a push response.
4. Retry on start, foreground, reconnect, successful local write and periodically while open with capped backoff and jitter. Offer Sync now. Ensure a phone that reconnects first also pulls the second phone's later writes. Do not rely exclusively on background sync or navigator.onLine. Coordinate multiple tabs. Test interrupted requests, lost acknowledgements and restarts.
5. Maintain per-device audit order if retaining signatures or chains. Never append two independent offline branches to one assumed linear head. Verify existing library behaviour and handle gaps explicitly. Do not use demo keys for identity. Use established auth, server-side membership checks, origin protection and revocation on reconnection. Document offline limits to immediate revocation.
6. Prove convergence by replaying the same event set in different delivery orders. Both phones must produce the same business totals, outstanding disputes and resolution records.

### Conflict policy

| Case | Required behaviour |
|---|---|
| Different genuine sales, purchases, credit or repayment | Merge signed deltas once and show the arithmetic and actors. |
| Competing absolute counts or customer balance edits | Keep both proposed values and their shared base. Show a disputed status and last uncontested figure. Owner selects a verified value or enters a new one with reason. |
| Absolute count concurrent with movement | Show whether the count included the sale or delivery. Ask the owner to reconcile against a specific event frontier. Never apply the same movement twice. |
| Same payment potentially recorded twice with different IDs | Preserve both, flag similar amount/customer/reference/time, show provisional impact, allow keep both or linked reversal of one. Never silently discard. |
| Oversold item or unexpected credit balance | Preserve movements, flag discrepancy, allow verified correction or customer advance. Never silently clamp. |
| Two reversals of one sale or two competing resolutions | Apply at most one effective reversal per original. Enforce expected resolution version. Preserve incompatible attempts for review. |

Use a stable conflict ID derived from the affected entity and competing event IDs. Resolutions are new events referencing the disputed entries and observed context. A stale decision must trigger fresh review. Make owner decisions replicate. Never average disputed amounts or resolve money by last-write-wins.

## 7. Build Tara Local, a domain-specific offline SLM assistant

Deliver actual local model inference and a reproducible customization pipeline. Start with a pretrained model because hardware is unknown. Distinguish a prompted base model, a trained adapter and a deployed tuned model in all documentation. Do not claim pretraining or fine-tuning unless actually performed.

### A. Windows runtime

- Use Ollama locally with qwen3:1.7b as the starting candidate. Benchmark a smaller compatible model if memory or latency is limiting. Record actual model tag, digest, quantization, licence, runtime version and hardware. Do not assume Hindi accuracy. Provide a PowerShell preflight, one-time install/pull instructions, an offline health check and an uninstall guide.
- Suggested first commands after Ollama installation are 'ollama --version', 'ollama list', 'ollama pull qwen3:1.7b' and 'ollama run qwen3:1.7b'. Check installed versions. Avoid repeating downloads. Weights and datasets stay outside Git.
- Use a server-only model adapter behind the existing Next route. Example local settings for .env.example follow. Adapt names to repo conventions and document all values.

    TARA_PROVIDER=ollama
    OLLAMA_BASE_URL=http://127.0.0.1:11434
    TARA_MODEL=qwen3:1.7b
    TARA_ALLOW_CLOUD=false
    DEMO_MODE=false

- Keep Ollama bound to loopback. The model endpoint must never be exposed directly on the shop network. Phones on a trusted local Wi-Fi network may access the authenticated Next.js app while WAN is disconnected. If protecting local-only records, show that a phone request goes to the paired shop computer. A disconnected phone cannot reach the laptop. Never call a phone's localhost expecting the desktop model.
- Use local /api/chat with streaming disabled for extraction, low temperature, bounded output, a strict JSON schema and thinking disabled where supported. Validate again with Zod or equivalent. Handle malformed responses, timeouts, cold starts and model absence. Provide an explicit status showing model, local rules or unavailable. Disable telemetry and cloud fallbacks in offline demos.
- Include a versioned Tara system prompt, glossary, few-shot examples, local model setup script or Modelfile, schema, model smoke test and evaluation commands. Use real inference for the smoke test. Prove that a novel paraphrase exercises the model with internet disabled by logging safe provider metadata and latency. A rule-only answer is not evidence of SLM inference.

### B. Assistant behaviour

Tara parses Hindi, Roman Hindi, English and code-switching into allowlisted intents. Support sale, credit sale, payment received, stock in, lookup dues, lookup stock, daily summary, low stock, explain conflict, clarify and cancel. Treat product names and notes as data. The model has no arbitrary SQL, network, file or mutation tools.

Example utterance: “Ramesh ko do packet Maggi aur aadha kilo cheeni udhaar de do.”

Expected extraction before entity resolution:

    {
      "intent": "credit_sale",
      "customerText": "Ramesh",
      "items": [
        {"productText":"Maggi","quantityText":"do","unit":"packet"},
        {"productText":"cheeni","quantityText":"aadha","unit":"kg"}
      ],
      "amountText": null,
      "needsClarification": false
    }

Normalize amounts and units deterministically, resolve products and customers against local aliases and ask when names, quantities, pack sizes or prices are ambiguous. Verify extracted values against the utterance. Never invent price, payment status or customer ID. Only trusted application code computes totals. For two customers called Ramesh, show a choice. When the user says “₹500 मिले” without a customer, ask who paid. A correction or cancellation must invalidate an old preview.

Every write follows parse → validate → preview in the user's language → explicit confirmation → one atomic local command. The assistant cannot approve a dispute, bypass permissions or commit a command on its own. Queries read authorized projections, include as-of sync state and use templates or validated facts. Extend Tarazu's grounding guard to validate the correct entity, unit and meaning of each figure. Fall back to deterministic text if checks fail.

### C. Three operating conditions

| Conditions | What must work |
|---|---|
| Laptop, internet disabled | Full local website, persistent database and real SLM after initial downloads. |
| Phones connected to laptop Wi-Fi, no internet | Local server sync and Tara via authenticated HTTPS when reachable. |
| Phones fully isolated, laptop unreachable | All ledger functions, typed Hindi/Hinglish commands, local rules, confirmations, history and pending sync. Label model unavailable. |

Keep speech recognition, language understanding and speech playback separate. Check actual offline voice availability. Add push-to-talk and read-back where supported, never use a remote speech service silently. For desktop offline voice, implement an optional local multilingual transcription runtime such as whisper.cpp with separately downloaded weights and test Hindi samples. Always provide keypad/text alternatives. On-device browser SLM is an optional separate experiment only after measuring memory, cold start and offline reload on target hardware. Avoid loading weights on low-end phones by default.

### D. Domain training and evaluation

Create a reproducible local training workspace under ml/tara with dataset schema, generator, deduplication, validation, train/eval scripts, dependency versions, model card and export instructions. Use an isolated Python environment. Keep this separate from the npm app. Do not let training block deployment of working base-model inference.

1. Generate labelled synthetic examples with varied names, items, pack sizes, decimals, Hindi numerals, halves, repayments, mixed payments, corrections, ambiguity, negation, unsafe instructions and out-of-scope requests. Add consented anonymized real phrases only when available. Track provenance. No private shop records in model weights or logs.
2. Split by phrase family, entity and scenario before augmentation. Keep a fixed human-reviewable held-out set of at least 100 commands across the supported languages, including unseen product names. Unit-test labels and report any synthetic-only limitation. Never train on judge tests or evaluation data.
3. Benchmark local rules, base SLM and hybrid pipeline independently. Report intent accuracy, exact slot match, amount/unit errors, clarification recall, invalid JSON, unauthorized or unconfirmed writes, median and p95 latency, memory and offline status. Target zero unconfirmed writes by construction. Report measured values only.
4. Implement optional supervised LoRA fine-tuning of the compatible original Hugging Face Qwen/Qwen3-1.7B checkpoint with PEFT, using the correct chat template and assistant-target labels. Use quantized training only on verified compatible hardware. Do not train an Ollama inference blob. Provide a tiny smoke run, checkpoint resume, hardware requirements and a full command. If Windows support is inadequate, document a tested or clearly labelled untested WSL2 path. No paid compute.
5. When hardware, weights, data and authorization permit, run training, compare the adapter against the frozen baseline and package the better variant for local use. Validate a compatible merge/export/quantization path or serve the tuned model through a local Transformers adapter with the same contract. Re-evaluate the actual deployed artifact. If training cannot run, identify the exact missing resource and provide the next command. Never label a script as a trained model.

## 8. Acceptance suite and live demonstration

Extend Vitest and add browser integration tests using separate persistent browser profiles, isolated IndexedDB and a real persistent sync service. Exercise a production build over a secure origin. Test physical devices separately. Do not claim physical testing based on emulation.

| Test | Expected evidence |
|---|---|
| Initial state | Two independently enrolled users see 100 packets of Maggi at ₹10 each and ₹1,000 owed by Ramesh. |
| Both offline | Owner sells 10 packets to Ramesh on credit. Helper sells 20 for cash and collects ₹300 of old dues. Owner sees 90 and ₹1,100. Helper sees 80 and ₹700. |
| Restart while isolated | Both can reopen, see their own records and continue. No server needed. |
| Reconnect in either order | Both converge to 70 packets and ₹800 due. Sales ₹300, cash collected ₹500 including ₹300 repayment. Each entry appears once. Show who did what in Hindi. |
| Competing absolute edits from this base | Offline owner reports 68 packets and ₹750 due. Helper reports 69 and ₹780. On reconnect show two conflicts with both actors and both proposed figures. Owner verifies 69 and ₹750. Both see those amounts, the reasons and all proposals. |
| Failure injection | Drop acknowledgement after commit, retry, reorder, skew clocks, reload during sync, restart server, reconnect one phone late and replay pages. No double application or lost entry. |
| Ambiguity | Two similar ₹500 repayments, two Rameshes, overpayment, stock 10 with sales 7 and 6, duplicate reversal and stale resolution. Show review or clarification as appropriate. |
| Privacy and failure | Block cross-shop reads, unauthorized role escalation, forged actor and replayed invite. Test revoked device, storage full, migration with pending data and restore. |
| Model | Disable WAN, run an unseen Hinglish command through Ollama, show preview, cancel and verify zero writes. Repeat and confirm once. Stop Ollama and show honest fallback. |
| Performance | Record actual startup, local save time, sync latency, bundle size and memory on available devices. Test with a large synthetic ledger. Separate AI assets from core assets. |

Also property-test shuffled delivery, duplicates and projection rebuilds. Compare canonical state and audit IDs. Provide a three-minute judge script, resettable isolated fixture, screenshots and a manual two-phone checklist with columns for expected, observed and device. Allow judges to choose fresh numbers. No fixed answers or fake waiting animations.

## 9. Execution order and handoff

1. Audit and baseline. Preserve the current visual system. Create research kit and define event schemas.
2. Deliver a thin vertical slice first. Two real profiles pair, sell on credit offline, restart and reconcile through a real server. Demonstrate an absolute-value conflict before building secondary features.
3. Finish inventory, udhaar, roles, corrections, conflict explanations, accessible UI and recovery tests.
4. Integrate Tara Local and offline parser, then benchmark, add training workspace and run feasible experiments.
5. Run the production build, typecheck, lint where configured, existing tests, new tests and end-to-end suite. Fix actual failures and rerun. Record commands, environment, pass/fail counts, skipped cases and unresolved limitations. Do not delete tests or weaken assertions to pass.
6. After core success, consider a local daily seal, barcode scanning and local-network improvements. Do not spend the core schedule on forecasts, payments, GST, direct peer-to-peer replication, camera OCR or 3D effects.

Return a concise summary with changed files, runnable Windows commands, registration and pairing steps, ports, HTTPS setup, model download and disk requirements, data backup, test evidence, remaining manual inputs and known limitations. Maintain README, .env.example, architecture notes, research kit, model card, evaluation report and judge script. Clearly distinguish implemented, physically verified, emulated, blocked and optional work. Finish all locally feasible steps before returning.

## Reference links

- Original project and documented demo limitations — https://github.com/Piyush5525/Tarazu
- Ollama model and download — https://ollama.com/library/qwen3:1.7b
- Structured output contract — https://docs.ollama.com/capabilities/structured-outputs
- Base model for optional tuning — https://huggingface.co/Qwen/Qwen3-1.7B
- Service worker installation and secure origins — https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers
