# Original work vs hackathon additions

- Pre-existing (before this branch): Tarazu gold-ledger app (git history: commits `first commit` … `bfe95d8`). Reused: UI style, i18n helper, Tailwind setup. The gold-ledger screens, ledger engine and tests were removed from the working tree afterwards (still in git history).
- Added on branch `ps3-kirana` for Problem Statement 3: everything under `shared/core/ledger`, `shared/ai/tara`, `backend/src`, `src/components/retail`, retail pages, `scripts/`, `e2e/`, `ml/`, the new tests, and these docs.
- **Eligibility:** whether building on a pre-existing project is allowed under the hackathon rules is **unverified**. The organisers should be asked; this file exists so the answer is easy to give honestly.
- Third-party: Next, React, Dexie, zod, Tailwind, Ollama, Qwen3-1.7B (check its licence before redistributing weights; weights are not in Git).
