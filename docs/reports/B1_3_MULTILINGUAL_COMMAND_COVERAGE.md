# B1.3 Multilingual Command Coverage

Status: development work. The tests are developer-written. They are not an independent evaluation.
Branch: `system-ac/stabilization`. The parent commit is `0b4f953`, which has the B3.4.7 harness.

## 1. Why this phase

The B3.4.7 blind evaluation is consumed, and its sentences were **not** used for tuning. Only its totals guided this work:

- 11 of 22 actionable intended-text cases completed.
- 0 of 29 ASR cases completed.
- 73 `unsupported_command` results.
- No Bengali case completed.
- Unnecessary clarifications appeared when a cash sale named its own amount.
- One read intent was wrong.

New development cases were written from these totals (`tests/b13/cases.ts`). On the state before B1.3, 25 of 110 cases did not match the expected result. They showed these root causes:

| Root cause | Example of the *kind* of sentence (new, developer-written) | Fix |
|---|---|---|
| A noun-form repayment was not recognised as a repayment | "record a payment of 150 rupees from Ramesh in cash" | `PAYREC` phrases (`record a payment`, `payment of`, `payment from`). `payment` is now a cue for a received amount. |
| Devanagari stock-add verb forms were missing | "… स्टॉक में जोड़ो" | `STOCKIN` gained the verb forms. `STOCK_JOD` makes the jod verb unambiguous only when it comes **right after** "stock mein". The B1.1 decision still applies: "stock mein 5 kilo jod do" is ambiguous. |
| Weak words were treated as a question | "105 rupees total", "35 rupaye ke hisaab se" | `WEAK_READ` (total, sum, hisaab, कुल, list, report, …) no longer makes a clause a read when the sentence has a sale or stock verb and the clause has a number. `READ_STRONG` = `READ_CUE` minus the weak words. |
| Question words were missing | kaunsa / कौनसा, "has my data …" | Added to `READ_CUE`. Bare "has/have" is **not** a cue, because "he has not paid" is not a question. |
| Devanagari read topics were missing | एक्सपायर, सिंक | Added to `READ_TOPICS` (safety) and to `EVIDENCE` (arbiter). |
| An udhaar sentence with a bare count was read as a repayment | "Sunita Devi ko 2 Lux soap udhaar diya" | `crGoods`: on udhaar, a bare count with no money word means goods given on credit. |
| A Hindi UPI receipt was not attested | "पैसे आ गए" | Added to `ATTEST` in `payment.ts`. This is still only the shopkeeper's word. |
| A repayment that names goods became a repayment (**this was an unsafe proposal**) | "X paid 100 rupees for 2 packets of Parle-G cash" | `bind.ts`: a repayment that has products or quantities gives `incompatible_entities`. |
| An answer to "Cash or UPI?" lost its amount | "200 rupaye cash" | The answer for the payment mode also fills a still-missing amount. It takes only one plain amount; two amounts are asked. |
| Bengali sentences were all unsupported | — | See section 3. |

## 2. Languages and commands

Every intent below was tested in English, Devanagari Hindi, and Roman Hindi or Hinglish (mixed script included). The case ids are in `tests/b13/cases.ts`.

| Command | Intent | Notes |
|---|---|---|
| Stock add | `ADD_STOCK` | add / received / stock in / स्टॉक में जोड़ो / stock mein daal do / maal aaya |
| Cash sale | `CREATE_SALE` (cash) | sell / becho / बेचो / bik gaya |
| UPI sale | `CREATE_SALE` (upi) | Needs an explicit receipt: "payment received", "aa gaye", "पैसे आ गए". A QR scan or "pending" is **not** a receipt. |
| Udhaar sale | `CREDIT_SALE` | udhaar / on credit; the customer is required |
| Repayment | `RECORD_PAYMENT` | "paid", "ne diye", "record a payment of"; it never contains goods |
| Stock, sales, balance, expiry, reorder, performance, sync, help | read intents | answered from the ledger; no writes |
| Draft cancel | `CANCEL` | drops only the unfinished draft |
| Returns | `RETURN_SALE` | unchanged since B1.1; needs a bill reference |

The following pairs stay distinct. Contrast cases k01–k10 and a14 cover them:

- sell vs receive stock
- repayment vs sale
- an udhaar question vs recording udhaar
- money received vs money promised ("kal degi", "will pay later")
- expiry vs performance

## 3. Bengali: the exact support boundary

| Supported | Not supported |
|---|---|
| **Reads**: today's sales, stock (overall or one item), a customer's balance, expiry, reorder, performance, sync, help (cases b01–b08, b18) | **All Bengali data-changing operations**: sale, udhaar, stock add, repayment, return |
| Bengali digits ০–৯ (already converted by `asciiDigits`) | Bengali compound number words 21–99 (একুশ, বাইশ, …), which are irregular. Write digits instead. |
| Number words 0–20, the tens, শো/শ/একশো, হাজার, লাখ, কোটি. নয় is in `AMBIG` because it means both "nine" and "is not". | Romanised Bengali ("bikri koro", "nogode"). It is not detected as Bengali, so it is not understood. It never becomes a write (b16, b17). |
| Units প্যাকেট, কেজি, গ্রাম, লিটার, পিস. Money টাকা, পয়সা. | Bengali alias lists for products and customers. Only aliases that the owner verified are used. |
| Negation: না, নয়, নেই, নি, নাই, করো না, … (`HARD_NEG` / `SOFT_NEG`) | |
| Reviewed Bengali text for clarifications (`clarify.ts` `BN`). The `Clarification.script = "bn"` flag lets the UI show `question.bn`. | |

**Writes are disabled by default.** The check is `gateway.ts` → `handle()`. It runs **on the original text**: nothing is translated or transliterated first. A turn that contains any Bengali script and is not a read gets `bengali_writes_disabled`, and the open draft is deleted. That covers:

- a Bengali write cue (`bengaliWriteCue`);
- a Hindi or English write that contains Bengali digits or words (b14, b15);
- a Bengali answer to an open draft question (scenario s08).

This switch is not configurable at runtime. Turning Bengali writes on needs its own validated phase.

## 4. Preserved protections

Every one of these protections still passes in the full suite. None was weakened:

- negation (hard and soft)
- multi-intent
- repeat-previous
- approval-without-proposal
- permissions
- refunds
- pending and failed UPI
- amount roles
- stale drafts
- idempotency
- atomic operations
- preview hash
- final confirmation

One existing test kept its strict expectation: "stock mein 5 kilo jod do" → `AMBIGUOUS_VERB`.

## 5. Files

- `shared/ai/tara/safety.ts`: vocabulary, weak read cues, PAYREC, crGoods, STOCK_JOD, `BENGALI`, `bengaliWriteCue`.
- `shared/ai/tara/arbiter.ts`: evidence for Bengali and Devanagari reads.
- `shared/ai/tara/b2/numbers.ts`: Bengali numbers, units and money; unit-price cue "hisaab"; received-amount cue "payment".
- `shared/ai/tara/b2/payment.ts`: Hindi and Bengali attestation phrases.
- `shared/ai/tara/b2/clarify.ts` and `contract.ts`: `bengali_writes_disabled`, `Text3.bn`, `Clarification.script`.
- `shared/ai/tara/b2/gateway.ts`: the Bengali write gate; the payment-mode answer also takes the amount.
