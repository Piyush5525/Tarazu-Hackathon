# Tarazu Lite | Replacement build prompt for Claude Code

Work directly in my current Tarazu clone. The original project is https://github.com/Piyush5525/Tarazu. Implement this specification end to end. This is my updated product scope and supersedes feature requests in earlier Tarazu prompts. Follow applicable engineering and safety instructions. Read the existing code and project notes to understand what already works. Give me a short audit, then keep implementing, running and repairing the product in the same session. Do not stop after planning.

## 1. The shopkeeper's job

I run a small kirana shop. My stock and customer debts are on loose sheets, in notebooks or in Excel. Let me bring them into Tarazu without retyping everything. After that I want to say “Tara”, speak in my preferred language, hear what she understood, correct a mistake and save. At closing time tell me what sold, what is sitting unsold and what I might need to order. I may struggle to read. My helper and I may have cheap phones with no signal.

Keep the Tarazu name, Tara, recognizable colours, simple icons, typography and existing lightweight components. The product is an offline stock and udhaar register with voice, handwriting, file import and simple sales insights. Every feature must serve this workflow or the mandatory Hack the Heights PS3 demonstration.

### Scope cleanup is part of delivery

1. Inspect git status, current branch, untracked files, applicable instructions, source, lockfile, legacy prompts, tests, migrations and current data storage. Preserve uncommitted work. Use a dedicated local branch. Make removals reversible through version control. Do not publish or push.
2. Inventory actual routes, components, imports, API calls, packages, workers, assets, model files and network requests. Establish production bundle sizes and baseline tests before changing them. Record keep/adapt/remove decisions with paths in docs/lite-progress.md.
3. Remove obsolete jewellery, karigar, gold, wedding, trust passport, lending, agent debate, marketing, movie/demo, decorative 3D, heavy avatar, ornamental animation, irrelevant dashboards, unused cloud AI proxies, obsolete fixtures and unrelated active routes. Remove dead code, dependencies, assets, server handlers, stale caches and configuration after checking references. Hiding links alone is insufficient. Keep a small static Tara icon. Retain useful ledger, voice, localization, accessibility, identity, synchronization and integrity code.
4. Update stale product documentation and tests. Replace obsolete domain-only tests with equivalent retail coverage where the invariant still matters. Never remove failing tests to make the build appear green. Preserve original work in Git history. Never delete customer records, local databases, private data, secrets, unknown untracked files or unrelated user changes. Keep retail data in a versioned namespace and provide migration/rollback for existing retail users. Never reinterpret gold balances as money or packets.
5. Stay with the current TypeScript/Next.js frontend if viable. Optimize it before changing frameworks. Avoid a parallel rewrite. If measurements prove a native Android bridge is needed for offline audio or vision, isolate it behind the same domain interface and reuse the UI. No mandatory cloud service, paid API, or ongoing subscription.

## 2. Four screens and one way to save

First run: choose language by hearing labelled samples, create or join a shop, then choose “Photograph my register”, “Import Excel”, “Speak” or “Start empty”. Allow skipping import. Offer one short spoken practice task. No recurring login or forced onboarding on offline restart.

Use four destinations with one consistent Tara button. Put language, backup and staff pairing under settings. Show a review badge only when needed.

| Screen | Essential jobs |
|---|---|
| Home | Large Sell, Stock in, Give credit and Payment received buttons. Visible offline and pending status. Recent entries and undo. |
| Stock | Search products, add or correct quantities, see current amount, restock, record returns or damage, inspect history. |
| Khata | Find or create a customer, opening dues, new credit, payment, partial payment, advance, correction and statement. Make who owes whom unambiguous. |
| Insights | Best sellers, slow sellers, no sales, likely run-out and suggested reorder with Listen and a plain-language reason. |

On both Stock and Khata expose the same four entry modes: **Speak, Camera/gallery, Excel/CSV, Type/tap**. Keep all four accessible after onboarding. A sale can be cash, credit or partly paid. Record every sale, since stock counts alone cannot establish demand.

Use 48px or larger tap targets, legible numerals, simple illustrations plus short labels, local scripts, high contrast and a 320–360px layout. No meaning conveyed by colour alone. Give important screens Listen, Repeat, Slower, Back and Cancel controls. Allow interruptions. Never require reading a paragraph or typing to complete a routine sale. Offer headphone/private mode before announcing customer dues.

### Shared pipeline

All four sources must call one tested domain service.

Capture → extract source rows → identify transaction type → normalize units and names → validate → show and speak draft → clarify uncertain fields → confirm → atomically save → announce result → sync.

Model output is an untrusted suggestion. A draft contains source, file/page/row or utterance reference, proposed action, observed entity version, product/customer candidates, original spans, quantity, unit, price, paid amount, business date, confidence evidence and unresolved fields. Preserve source-to-row links during review. No write from merely opening a file, hearing a wake word, model inference or retry. A user correction invalidates the old approval. Confirm the exact revised draft once. Undo creates a linked reversal.

## 3. Import a real notebook or spreadsheet

### Excel and CSV

- Support XLSX, CSV and TSV locally. Detect file content and encoding, delimiters, header row, multiple sheets, blank lines and regional digits. Provide downloadable inventory, customer dues and sales history templates. Support legacy XLS only with a safe, tested reader or explain local conversion. Never execute macros, formulas or external links. Ask about ambiguous date formats. Limit decompressed size, row count and image size with a recoverable message.
- Map synonyms such as माल, नाम, नग, Qty, closing stock, उधार, जमा, बाकी and rate. Preview the mapping and remember confirmed shop aliases. Recognize SKU, pack size, product, unit, amount on hand, unit cost, sale price, customer identifier, opening balance, payment, quantity sold and date. Require only fields appropriate to the selected operation.
- Ask whether rows are opening balances, a physical count, incoming stock, historical movements, sales or payments. Explain “I counted 25” versus “25 arrived”. Never count an opening amount as revenue. Never invent missing dates, prices or customers. If the same book contains opening figures and history, ask which cutoff applies and avoid replaying included movements. Import past sales for analytics only when already reflected in opening balances.
- Parse large files lazily in a worker with bounded batches, progress, cancel and resume. Stage rows outside the ledger. Show valid, uncertain, duplicate and rejected groups. Read totals aloud and allow row-by-row spoken review. Permit confirmation of a clearly selected valid subset. Preserve unresolved rows. Use stable batch and row IDs, normalized content checks and shop-scoped duplicate review across devices. Retrying an interrupted import must never double-post. Support safe batch reversal with dependency checks.

### Handwritten paper to structured entries

- Accept camera or existing image offline. Give spoken framing guidance, preview, crop, rotate, retake, perspective correction, orientation detection, glare/blur checks, contrast adjustment and original-image comparison. Process one bounded image or tile at a time. Never send originals to external services.
- Detect page type, headings, columns, ruled and unruled rows. Segment rows/cells and keep coordinates. Handle Hindi/English mixed writing, local numerals, decimal amounts, ditto marks, crossed-out items, dates, carry-forwards and totals. Never post a subtotal as a product. If a strike-through or debit/credit direction is ambiguous, request review.
- Benchmark real local handwriting recognition separately from printed OCR. Use a compact script-specific recognizer on supported phones and a stronger local desktop recognizer if useful. Inspect model weights, licence, script coverage, inference costs and offline availability first. Compare real examples before choosing. Printed OCR or a text-only SLM cannot by itself demonstrate handwriting recognition.
- Present each row beside its image crop. Highlight uncertain digits, speak critical fields and allow “second line, fifteen not fifty” in the chosen language or manual correction. Check quantity × rate against the source amount where applicable. Never silently repair a mismatch. Resolve product aliases using the catalogue, show candidates for similar names, and keep original spelling for new items.
- Example page: “चीनी 12.5 किलो”, “Maggi 70g × 24 pkt”, “रमेश बाकी ₹750”. With the user's confirmation these become 12,500 g sugar, 24 packets of the 70 g SKU and ₹750 opening dues. Never treat the pack weight as the number sold. Mixed pages may require separate inventory and khata approvals.
- Offer local, opt-in handwriting personalization. Save a corrected crop and its verified transcription only with separate explicit permission. Provide view, export and delete controls. Remove unneeded raw media after confirmation by default. Do not use private pages in shared training data.

## 4. Tara voice and Indian languages

Target English plus all 22 Eighth Schedule languages: Assamese, Bengali, Bodo, Dogri, Gujarati, Hindi, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri/Meitei, Marathi, Nepali, Odia, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu and Urdu. Support Hinglish and local names written in Roman script. Account for right-to-left layouts and alternate scripts. Make every language selectable with its native name and audio sample where available. Keep language packs independent so a shop installs only those it needs.

Implement all feasible languages now. Exercise an end-to-end Hindi/Hinglish and English flow first, then systematically expand. Maintain a matrix per language and device for UI, speech recognition, speech playback, wake word, intent parsing, handwritten script and actual offline tests. A translated menu does not prove voice or handwriting support. Label unsupported combinations honestly and give the best accessible alternative. Never silently switch to English or online recognition.

### Conversational state machine

- Provide explicit opt-in hands-free mode. With the app active, listen locally for “Tara”, “तारा” and tested pronunciation variants using a tiny keyword detector. Show an unmistakable microphone indicator, pause switch and tap-to-talk fallback. Stop listening when disabled. Never stream ambient audio, store it by default or promise background/locked-screen operation without device tests.
- On wake, answer immediately in the chosen language. Hindi example: “हाँ, बताइए। क्या मदद चाहिए?” English example: “Yes, how can I help?” Support a command spoken immediately after “Tara” without losing the first words. Suppress self-triggering from the speaker. Handle noisy counters, false wakes, timeouts, interruptions, permission denial and low battery.
- Understand stock, sales, credit, repayments, corrections, cancellations and queries. Normalize local number words, सवा, डेढ़, ढाई, आधा, पाव, rupees, paise, kg, grams, pieces, packets, cartons and litres. Ask for missing carton conversion. Distinguish “₹500 का सामान दिया” from “₹500 मिले”. Never guess between two customers called Ramesh.
- Show text AND speak a natural summary in the selected language. Use offline installed voices or verified local voice packs. Include the item, unit, customer, price, paid amount, change in dues and resulting balance when relevant. Allow “yes”, “no”, “repeat”, “change quantity”, “cancel” and equivalent local phrases. A random yes outside an active confirmation window must do nothing. Reconfirm if state changed during review.
- Example with known prices: “तारा, रमेश को दो मैगी और आधा किलो चीनी उधार दो।” At ₹10 per packet and ₹40/kg, say “दो मैगी और आधा किलो चीनी। रमेश के उधार में 40 रुपये जोड़ूँ?” If corrected to three packets, the new total is ₹50. No movement until confirmation. On confirmation, reduce stock by three packets and 500 g, and increase dues by ₹50 once. Display and speak the result.

## 5. Offline AI that fits the hardware

Detect CPU, RAM, GPU/VRAM, disk, OS and installed runtimes. Measure the weakest available phone independently. Use one-time downloads and resumable, removable language packs with sizes shown before installation. Ship no desktop weights in the mobile shell. Never load every model at startup.

| Mode | Required behaviour |
|---|---|
| Fully isolated phone, no laptop | Ledger, stock, history, spreadsheet parsing, review, basic insights and all core transactions work after offline restart. Run installed speech, wake and handwriting packs locally where possible. If a pack cannot run, preserve the source as a local draft and offer immediate manual entry. Show exactly what is pending. |
| Phone and laptop on local Wi-Fi without internet | Pair securely, synchronize and optionally use more accurate local inference. Obtain permission for transferring a photo or voice clip to the shop computer. Protect the connection. |
| Desktop without internet | Run the full local workflow with all installed models, including real handwritten-page processing, spoken confirmation and Tara commands after installation. |
| Weak or returning internet | Push small ledger changes, pull missing entries and resume interrupted requests automatically. Never require WAN for the counter or upload raw media by default. |

Aim for isolated phone voice and photo processing. A queued photo is a fallback and must be marked incomplete for isolated recognition. If the PWA cannot meet a required on-device capability, test a minimal Android runtime bridge before declaring it blocked. Test with WAN disabled and again with all network links disabled.

### Model choices and actual training

Use distinct components for keyword detection, transcription, speech synthesis, handwriting recognition, table parsing and intent extraction. Start with the existing Tara logic and benchmark compact local candidates. Possible starting points include sherpa-onnx keyword spotting, multilingual whisper.cpp or AI4Bharat IndicConformer for ASR, verified local device voices or Indic Parler-TTS on desktop, and a locally runnable handwriting recognizer for each target script. Verify official model cards, access conditions and device compatibility before installing. Avoid mandatory gated models when an effective open alternative works.

Use deterministic parsing and a shop-specific dictionary for common commands. For flexible phrasing, evaluate a local small model such as Qwen3 1.7B through Ollama on the desktop if suitable. Configure loopback-only inference behind the authenticated app, cloud disabled, strict schema validation, bounded generation, timeout and safe fallback. Compare baseline rules against the hybrid approach on unseen examples. Keep a real local generative capability for PS3, such as interpreting paraphrases or explaining reconciled entries from validated facts. Show which provider actually ran. Models may propose structured drafts and explanations. Only trusted ledger code calculates amounts, checks permissions and commits confirmed changes.

Build reproducible local training and evaluation under ml/, outside the shipped phone bundle.

1. Create data schemas, annotation tools and commands for cropped handwriting lines/cells, corrected field labels, voice transcripts, intents, slots, positive wake phrases and hard negatives. Generate labelled synthetic examples for development. Use consented real handwriting, speaker and shop samples for real-world claims. Provide a printable sample collection sheet using fictional customer records.
2. Separate train, validation and test by writer, page, shop, speaker and phrase family before augmentation. Avoid duplicate crops across splits. For the personalization experiment, test unseen pages from the same writer separately from entirely unseen writers. Include poor light, skew, mixed scripts, noisy audio and uncommon product names.
3. Run a real baseline and error analysis. Implement and smoke-test a compatible recognition fine-tuning workflow for weak handwriting scripts. Adapt the image recognizer using verified crop/transcription pairs. For intent errors, try vocabulary mapping first, then supervised LoRA on compatible original model weights where justified. Do not train an Ollama inference file. Train a wake detector if generic keyword recognition fails. Never pretrain a large model from scratch by default.
4. Run feasible training locally, save checkpoints, validate exported or quantized artifacts on target hardware and compare with the frozen baseline. Use a repeatable environment, versions, fixed splits, seeds, model licences and rollback. Keep the better measured model. Never activate an untested model or automatically train on unverified entries.
5. Report handwriting character error and exact accuracy for numbers, customer, SKU, units, debit/credit direction and complete rows. Report voice intent/slot accuracy, false wakes per hour, missed wakes, confirmation failures, p50/p95 latency, peak RAM and model sizes by device and language. Track wrong automatic postings separately with a hard requirement of zero unconfirmed writes. Provide counts and denominators. A script is not a trained model. If data, consent, compute, model access or hardware is missing, document the exact blocker, required examples and next command. Continue all feasible work.

## 6. Small, reliable data layer and PS3 synchronization

- Use a production service worker and durable IndexedDB or the existing proven transaction store. Cache the complete core experience including direct route reloads, local fonts and selected offline packs. Keep UI state separate from persistent records. Use a persistent server database such as SQLite on the shop computer. Provide installation, trusted HTTPS and stable-origin instructions for two phones. Never disable certificate checks. Show whether assets, language packs and the last sync are ready before going offline.
- Store paise and base units as integers with explicit unit conversions and rounding. Use stable product variants and customer IDs, immutable historical prices, an append-only transaction log, rebuildable balances and a durable outbox. Each event includes shop, actor, device, unique ID, device sequence, causal context, applicable entity versions, time, source, operation ID and reversal references. Commit sale lines, stock, payment, credit and outbox together. Handle crashes, quota failures, app upgrades and recovery without false success. Provide owner-controlled backup and validated restore.
- Owner and helper enroll separately via a short-lived invite or pairing flow. Enforce shop boundaries, actor identity and permissions. Permit ordinary offline sales immediately. Only the owner resolves competing edits. Retain an audit trail showing who changed what. Never use shared demo identities for a real shop.
- Authenticate and validate each sync batch. Persist idempotently before acknowledging. Quarantine same ID with different content. Pull missing events with a durable per-shop cursor, paging and dependency handling. Reconnect on foreground, startup, successful write and network recovery. Back off on failure and let the earlier phone pull late arrivals. Show pending, synced and review counts. Minimize payloads, avoid full database transfers and test low bandwidth.
- Merge independent sales, receipts and credit movements exactly once. Distinguish “add 20” from “counted 20”. For concurrent absolute counts or balance changes preserve both values and their common base. Show both actors and explain the conflict aloud. Owner verifies or enters the true value, records a reason and creates a resolution referencing all affected entries. Replicate the resolution. If a count overlaps a movement, ask which sales the count included. Do not silently select the latest timestamp, average values, double-count repeated imports or clamp negative inventory. Flag similar payments for review and allow legitimate duplicates.
- Record real shopkeeper research in a short private research kit. Observe how an owner and helper record a sale, settle credit, count stock and correct errors. Test whether they can use the app without reading instructions. Record anonymized findings, task completion, design changes and retest. Never invent survey results or claim field validation without evidence.

## 7. Simple, explainable sales insights

Derive insights on-device from real completed sales, returns and inventory availability. Exclude opening balances, restocks, losses, repayments and reversed or duplicated imports from sales. Show as-of sync state. Never compare kilograms directly with packets. Offer revenue ranking across categories and unit ranking within comparable groups.

- Show best sellers, slowing items, unsold items and low stock over 7/30 days. Explain “no recorded sales” separately from out of stock, new product, missing data or a recently imported catalogue.
- Estimate demand from recent in-stock trading days. Display units per day, available days of evidence and the uncertainty. Use a simple moving average first. Backtest against a naive baseline on past windows before adopting a more complex model.
- When data is adequate, compute estimated days left = available stock ÷ positive daily demand. Suggested order = max(0, expected demand over lead time and review period + safety stock − available stock − confirmed incoming stock). Round appropriately to pack sizes. Ask for lead time rather than inventing it. No automatic orders.
- Example: 28 packets sold over 7 fully observed in-stock days gives 4/day. With 12 left, say “लगभग तीन दिन का स्टॉक बचा है।” When history is inadequate, display and speak that there is too little information. Show observed facts separately from estimates.

## 8. Performance and end-to-end proof

Measure before and after on a production build. Target a 2 GB RAM Android device or the weakest available equivalent. Start with a budget of 250 KB compressed initial JavaScript and 1 MB initial shell transfer excluding separately installed packs, under 3 seconds for a cached cold start, under 200 ms p95 local save and under 5 seconds for a familiar tap-based sale. These are goals to test. Report actual measurements and reasons for misses. Lazy-load parsers, camera and models. Use workers, indexes, pagination, bounded image buffers and incremental projections. Test 10,000 transactions, repeated capture, storage exhaustion, slow network, battery impact of listening and low-memory recovery.

Run the following against real product code. Use isolated automated browser profiles and a persistent server, then repeat on physical devices when available. Keep synthetic fixtures separate from live shops.

| Test | Required proof |
|---|---|
| Fresh start | Empty shop, language selection, no legacy links, no decorative payloads, reachable essential controls and no required API key. |
| Same entry four ways | In four isolated shops, record the same receipt by tap, voice, handwriting and spreadsheet. Compare normalized results and history. Correct one digit, cancel once, repeat a submission and verify no extra writes. |
| File recovery | Mixed-language columns, multiple sheets, duplicate rows, corrupt file, ambiguous dates, interrupted import, resume, photo of the same register and undo. No duplicate totals. |
| Actual paper | Photograph an unseen handwritten page with an ambiguous digit and a total row. Show crops and spoken corrections. Report real errors. A generated font sample is insufficient for this test. |
| Voice | Wake Tara in noise, give a command, change quantity, hear the revised amount, confirm once, cancel another and try ambiguous names. Disable mic access and verify a usable alternative. |
| Two phones disconnected | Start with 100 packets at ₹10 and Ramesh owing ₹1,000. Owner sells 10 to Ramesh on credit. Helper sells 20 for cash and collects ₹300 of older dues. Restart both offline. Local views are 90/₹1,100 and 80/₹700. Reconnect in either order. Both must reach 70/₹800. Sales ₹300, cash collected ₹500. |
| Absolute conflicts | Disconnect again. Owner records 68 packets and ₹750 due. Helper records 69 packets and ₹780. After sync show two disputes. Owner verifies 69 and ₹750. Both devices show those figures and the complete history. Test different numbers too. |
| Resilience | Lost acknowledgement, duplicate event, clock skew, slow link, stale resolution, simultaneous reversal, crash, offline reload, server restart and cross-shop access. Replay shuffled events and compare final states. |
| Predictions | Verify the 28-packet example, zero sales, missing days, returns, stockouts and opening-only import. Check that Tara reads the computed facts. |
| AI evidence | With WAN off run a new handwritten page and a new spoken phrase through local models. Record provider and timings without private media. Then isolate the phone completely, repeat and report precisely what runs on it. Stop model services and prove basic ledger continuity. |

## 9. Run until verified

1. Audit, measure and prune. Build a complete offline sale, credit and two-device sync path first.
2. Implement the shared draft review service, Excel/CSV and camera pipeline. Exercise real parsers and models as early as possible.
3. Implement wake word, speech, read-back, language packs and domain adaptation. Add the small insights screen.
4. For each phase run → inspect errors and UI → fix → rerun relevant tests → run regression suite → record results. Continue automatically through independent work. Avoid endless retries of the same failure. Never hide a failed test or a deferred language. Keep a resumable progress file.
5. Run production build, typecheck, lint where configured, unit, integration and browser tests. Start the actual app and local services, verify health, inspect the production UI at phone widths and give working local URLs. Keep working services available when the environment permits.
6. Deliver exact Windows PowerShell setup/start/stop commands, one-command local startup script, model download sizes and access requirements, phone installation/pairing, offline checks, import templates, research and training sheets, a short judge demo, test evidence, measured bundle and resource changes, removed files summary, supported-language matrix and outstanding items. Mark physical, emulated, unsupported and untested results distinctly.
7. Ask me only for genuinely missing resources or necessary approvals. Bundle requests for hardware, model access and consented samples. Do not request paid resources automatically. Do not report completion while a core requirement remains unverified. State exactly what is implemented, what is blocked and the shortest next action.

Begin now in this repository. The shopkeeper should be able to bring a paper book, hear Tara explain it, fix one mistake and leave with a working offline digital register.
