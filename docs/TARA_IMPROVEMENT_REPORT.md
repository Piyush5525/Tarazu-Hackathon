# Tara improvement report (24 December 2026)

## The "reload error"

**Reproduced in real Chrome and fixed.** After an app update, the service worker deleted the old version's files while a page of that version was still open. The next screen, or Tara, asked for a file that no longer existed and the page went blank with "Application error".

- The previous version's files are now kept for one more update, so an open page carries on.
- If a file is still missing, the page opens itself again once. After that it shows a plain screen with **Open again**, in three languages.
- Entries were never at risk: they are in the phone's own storage.
- `e2e/update-recovery.mjs` replays an update.

## Understanding

The sentences were **written by the developer**, not collected from shopkeepers. The validation set was kept apart: only its totals were looked at while working. One scoring mistake was corrected along the way.

| | Sentences | Before | After |
| --- | --- | --- | --- |
| Development | 302 | 177 (58.6%) | 302 (100%) |
| **Validation** | **103** | **55 (53.4%)** | **98 (95.1%)** |
| Wrong entry a person could have confirmed | both | 0 | 0 |

The validation figure is the one to quote. Another 2,500 scrambled conversations (`tests/tara-bench/scramble.test.ts`) caused no crash and no entry without a Yes.

## Faults fixed

| Fault | Severity |
| --- | --- |
| "Yesterday" and "this week" were answered with today's figures | High |
| Two quick taps on send left two previews, each with a live Yes | High |
| "Total due" added only the ten largest debtors | High |
| An unknown item was answered with the low-stock list | Medium |
| Cash, UPI and udhaar could not be told apart in an answer | Medium |
| A failed question left no way to try again | Medium |

Also new: start buttons, links to the right screen, follow-ups ("aur kal?"), corrections ("nahi 15 nahi 50"), Alt+T, and a line that says what Tara is doing.

## Speed

Desktop Chrome, AMD Ryzen 7 7435HS, not a phone. Opening: median 21 ms, P95 34 ms. Answering a typed sentence: median 12 ms, P95 22 ms.

## "Hey Tara": BLOCKED

Calling "Tara" aloud has never been part of the app, which is why nothing opened. No wake word was added:

- openWakeWord's code is Apache-2.0, but its ready-made models are for non-commercial use only and none of them is "Tara".
- Picovoice Porcupine needs an account key. A forum post says its free tier ended on 30 June 2026; this was not checked with the company.
- A model of our own needs training and recorded voices, which was outside this work.

Tara opens with one tap or Alt+T instead. Nothing listens in the background.

## Limits

- Bengali can ask questions but cannot save money entries, by design.
- Voice was tested in desktop Chrome with the existing local packs and one public Hindi clip, not with shopkeepers or on a phone. The offline, cold-start and failure tests pass. Words appeared 2.4 seconds after Stop once the model was warm and 3.5 seconds the first time. A loaded model uses about 520 MB, which is a lot for a cheap phone. No speech code was changed.
- "Read aloud" uses the existing setting. What customers owe and the profit are never spoken by themselves.
