# B3.7 — Physical Android test harness and measurement checklist

**PROPOSED. No device has been tested.** Use with `device-results-template.json`. Record one file per (device, model build). Never put personal audio, transcripts of real people, model files or results containing private data in the repository; keep them outside it and share only counts and hashes.

## A. Before the run
- [ ] Licence review rows closed for this exact model (`B3_7_MODEL_LICENCE_REVIEW.md`); reviewer and date recorded.
- [ ] Build identifiers: app git SHA, runtime and converter versions, **SHA-256 of every model file** (compare to the manifest).
- [ ] Device facts: make/model, Android version, SoC, CPU cores/ABI, total RAM, free storage, battery health if available, developer options on, **screen brightness fixed**, battery saver off.
- [ ] Build has **no INTERNET permission**; confirm with `aapt dump permissions` (or Android Studio APK analyzer) and attach the output.
- [ ] Test recordings: consented or synthetic only; list with durations (e.g. 3 s, 10 s, 30 s classes), hashes, and which are unrelated speech. A reference transcript set from the desktop pipeline.
- [ ] Phone at ~100% battery, cool to the touch, same room temperature each run; note ambient temperature.

## B. Measurements
| # | What | How | Record |
|---|---|---|---|
| 1 | Install size | APK/AAB size + model files + app data after first run (`adb shell du -sk` on the app-private dir) | MiB each |
| 2 | Airplane-mode operation | Airplane mode on, Wi-Fi and mobile data off; install from the already-copied files; run the full suite | pass/fail; attach a device packet capture or `adb shell dumpsys netstats` showing zero bytes for the app UID |
| 3 | Model load time | cold (after process kill) and warm, 10 runs each | median, p95, ms |
| 4 | Latency | per clip class, 20 runs each: record-end → transcript; separate model time from audio-prep time | median, p95, real-time factor |
| 5 | RAM | peak PSS / RSS during load and during inference (`adb shell dumpsys meminfo <pkg>`, sampled each 250 ms) | MiB; also the lowest free system RAM seen |
| 6 | CPU | average and peak CPU % (`top -H` or Perfetto), thread count | % |
| 7 | Low-memory behaviour | run with other apps filling memory; note kills, `onTrimMemory`, failed loads, recovery after unload | observations |
| 8 | Battery | 100 consecutive commands from 100% (screen on, fixed brightness); battery % and `dumpsys batterystats` charge used; same period idle as a baseline | mAh or % per 100 commands |
| 9 | Thermal | 15 minutes of repeated commands; log `dumpsys thermalservice` status and battery temperature each minute; latency drift between the first and last 10 runs | °C curve, throttling status, drift % |
| 10 | Correctness vs reference | same recordings: transcript equality with the desktop reference, and WER delta; **separately** exact-match on digits, number words, negations (nahi/mat/not) and payment words (cash, UPI, udhaar) | counts |
| 11 | Pathology | how many transcripts trip the loop / length / script checks (`detectPathology`) and whether any legitimate one is flagged | counts |
| 12 | Cancel and timeout | cancel mid-run; force a timeout; app backgrounded mid-run; screen rotation | recovers? |
| 13 | Repeatability | same clip 20× → identical text? | yes/no, count of differing |

## C. Pass conditions (fill in BEFORE running, then do not change)
Write the numeric limits for: peak RAM, p95 latency for a 5 s command, install size, battery per 100 commands, thermal drift, parity thresholds. A run without pre-written limits is exploratory and cannot support a go decision.

## D. Reporting rules
Distinguish MEASURED (this device, this build), DERIVED, and NOT MEASURED. Report counts, not an overall "accuracy". One phone is one data point: say so. Do not extrapolate to other devices. Contextual hotwords stay disabled in every run.
