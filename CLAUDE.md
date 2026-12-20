# Tarazu — working rules

Offline-first shop book (sales, stock, udhaar, payments) for an owner and a helper on two phones.
Hackathon problem statement 3 ("The App That Works Without Internet"); brief in `docs/ps3-problem-statement.md`.

## Non-negotiables

- **No paid APIs, no cloud AI.** The only model is a local one through Ollama on loopback. Secrets live in `.env` only.
- **The model never does arithmetic or writes.** Every number comes from `shared/core/ledger`. A model only turns a sentence into a JSON parse that is validated, previewed and confirmed by a person.
- **Ledger is integer-only**: paise and base units, half-up rounding (`mulDiv`). No floats.
- **Events are append-only.** Corrections are new events (`REVERSAL`, `RESOLUTION`). `project(events)` is a pure function of the event set.
- **Never clamp or hide a conflict.** Competing absolute edits stay side by side; only the owner resolves.
- **A helper never receives cost data**; only the owner writes `RESOLUTION`.
- **Never present invented facts as real.** Demo values are labelled; unverified claims say so in the docs.
- Never disable certificate checks; never expose Ollama (11434) beyond loopback.

## UI

Assume the reader may not read well. Targets ≥ 48 px, icon plus label, a Listen button on anything he must understand, read-back before every save, big green yes / red no, everyday words. Lucide icons, no emoji. Every string goes through `useT()` with `en` / `hi` / `bn`.

## Commands

`npm run dev` · `npm test` · `npm run typecheck` · `npm run build` · `npm run serve` · `npm run test:e2e` · `npm run audit:ui`
After ledger/sync changes run `npm test`; after UI changes run `npm run audit:ui` (390 px, en/hi/bn). Keep TypeScript on 5.x.
