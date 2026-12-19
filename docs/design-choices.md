# Design choices (and what is still an assumption)

Real shopkeeper research has **not** been done for this build (see `field-research.md` for the kit). These choices come from the problem statement and common sense, and are **hypotheses to test**, not findings.

| Choice | Why (hypothesis) |
|---|---|
| Four big counter buttons, nothing else on the first screen | A busy shopkeeper needs the common job in one tap. |
| Icon + short word on every button, Hindi/English/Bengali, Listen button, read-back sentence before every save | The user may not read English well, or may not read at all. |
| Numbers as large digits with ₹, optional native digits | Digits are the part everybody reads. |
| Works fully offline; "All saved" chip says what is on the phone and what is waiting | The shop signal is patchy; the user must trust the phone. |
| Two people, two phones, one book: nothing is overwritten, both versions are kept side by side and the owner decides | Conflicting edits are the judge test; silently picking a winner would lose someone's entry. |
| "While you were away: Raju added 2 entries" banner and History showing who/which phone | The shopkeeper must see exactly what changed and who changed it. |
| Report page uses plain counts and one-line advice ("order about 29") | Predictions must be understandable and honest; estimates are labelled. |
| Scan a paper page, always reviewed | Many shops keep a paper register; reading it must save typing without risking wrong entries. |
| Few screens, no animation-heavy UI, ~250 kB per page, no 3D | Cheap phones. |
