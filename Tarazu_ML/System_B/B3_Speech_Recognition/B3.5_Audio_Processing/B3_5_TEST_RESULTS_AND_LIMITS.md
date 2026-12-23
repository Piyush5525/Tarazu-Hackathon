# B3.5 — Test results, offline evidence, performance, limitations

## Tests (`tests/speech/`, 47 tests, all use a TEST DOUBLE; none is an ASR benchmark)
Covered: missing/corrupt models, corrupted download, flipped byte on disk, cancelled and cancel-while-opening recordings, silence, clipping, too short/long, invalid/truncated/non-WAV input, unsupported language, mis-heard amounts and confusable numbers (flagged + readback), negations (refused), ambiguous commands, permission bypass (no review, reused, expired, hostile text, spoken policy changes, helper), UPI never bank-verified, Bengali write withheld, download interruption and resume (memory and real directory), I/O failure mid-install (no live pack), low memory, storage full, licence not reviewed, timeout, cancellation, failed-transcription recovery, busy guard, zero ledger events from review/submit/handle, static checks (no network primitive or ledger import in the speech modules; no weights/audio tracked).
Offline evidence: the engine test runs install → load → transcribe with `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource` replaced by throwing stubs; a pack manager with no fetcher reports an installed pack available.

## Desktop timing (`results/b3_5_desktop_infra_timing.json`, `B3_BENCH=1`)
Ryzen 7 7435HS, Node 24, synthetic audio, memory storage: 30 s 48 kHz→16 kHz mono prepare ≈ 10 ms; SHA-256 ≈ 181 MiB/s; 24 MiB install ≈ 0.2 s; full re-verify ≈ 0.14 s. **Phone: not measured.** These say nothing about model inference speed, accuracy or memory.

## Limitations
- No real ASR runtime; the engine has never run an actual model.
- Misheard text that is well-formed (e.g. 15 vs 50) cannot be detected automatically; only flagged for the person. A silently dropped negation ("mat") cannot be detected at all; only the person's review catches it.
- Audio thresholds are untuned; real noise untested. SHA-256 verification adds load time proportional to model size (≈1 s per 190 MiB on this desktop; slower on phones, unmeasured).
- Pack manifests for real models do not exist yet (licences unreviewed).
