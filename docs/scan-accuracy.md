# Scan a paper page: how it works and how good it is

**Pipeline (all on the phone, no internet once the reader is downloaded):** photo → shrink/enlarge to ~1800 px, grayscale, make the paper white → Tesseract OCR (LSTM, one block of lines) in the language(s) chosen → text → `parseSheet` (`src/lib/scan/parse.ts`) matches each line to a stock item and reads the quantity → the shopkeeper sees every line, fixes or removes it, picks the customer → the normal read-back sheet → one saved entry.

Why a person always reviews: OCR can be wrong, so nothing is saved from a photo without a "Yes". A line with an unknown item, a missing quantity, or a weighed item without a unit blocks "Next" until fixed (tested).

## Measured (`npm run scan:calibrate`, Windows laptop, headless Chrome, offline)
These are **synthetic**: lists rendered with computer fonts, then photographed by a screenshot. They are NOT real paper photos.

| Writing | Result |
|---|---|
| Printed Arial, English | all 4 lines exact |
| Same, small letters (26 px on a 900 px image) | all 4 lines exact |
| Handwriting-style font "Segoe Print", tilted 3° | all 4 lines exact |
| Thin pen-style font "Ink Free" | mostly wrong ("Wag 3", "Plscnit 12"): reviewer must fix |
| Hindi printed (Nirmala UI) | 3 of 4 lines exact; "12" read as "2" and "1" as "\|" |
| Bengali printed | all 3 lines exact |

Time: about 1 s per photo on this laptop. **Not measured on a cheap phone**, where it will be several times slower.

## Not done / honest limits
- No real handwritten notebook photo has been tested. Expect weaker results than the table; the review screen exists for that.
- Fuzzy matching tolerates small spelling slips but not a badly misread name.
- Bengali/Hindi *item names* must exist in the stock list (add a Hindi name or alias on the item) to be matched.
- A vision model (reads handwriting better) was considered and **not built**: it needs a multi-GB download and a stronger computer.
- The photo is not stored; only the confirmed entry is.
