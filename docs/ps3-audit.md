# PS3 audit: what the repo was, what changed

Starting point: Tarazu, a gold ledger for karigars and jewellers (Next.js 15, Zustand, in-browser state, Gemini optional).

## Reuse / change / retire
| Area | Decision |
|---|---|
| Next.js, Tailwind, framer-motion, lucide, i18n (`useT`) | Reused. `LT` type added so `bn` is optional on new strings. **Bengali is incomplete on the new retail screens** (CLAUDE.md asks for en/hi/bn). |
| Legacy gold ledger, karigar/jeweller screens, 3D scene, old Tara, their tests and assets | **Removed** in the cleanup commit to keep the repo aligned with PS3. Recoverable from git history (commit `bfe95d8`). |
| Old Tara (Gemini route, 3D avatar) | Retired. `/api/tara` rewritten: rules + local Ollama only. Old files left unused. |
| Storage | Was in-memory/localStorage with no server. Replaced for retail by Dexie (`tarazu-retail-v1`) + SQLite on the laptop. |
| Shell | Rewritten with retail nav + sync chip + service-worker registration. |

## Offline dependency map
- Needs internet: Google Fonts **at build time only**. Nothing at runtime.
- Needs the laptop (LAN only): pairing, sync, Tara model call. Everything else runs from the phone's IndexedDB.
- Voice: browser speech recognition may use the vendor's cloud on some Android builds. The UI discloses this once. Typing always works. Offline STT (whisper.cpp) is not built.

## Pre-existing issues found
- `/jeweller` crashed at build when the legacy store was uninitialised → legacy routes now gated on `ready`.
- Fonts fetched at build need network.
