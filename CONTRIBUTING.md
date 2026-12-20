# Contributing

## Branches
| Branch | Purpose | Who writes to it |
|---|---|---|
| `main` | stable application; always builds and passes `npm test` | pull request from `develop` only |
| `develop` | integration branch | pull requests from the two feature branches |
| `feature/frontend` | UI, components, layouts, dashboard, API integration (Developer 1) | Developer 1 |
| `feature/backend` | API, store, auth, business logic, security, performance (Developer 2) | Developer 2 |

Nobody commits directly to `main` or `develop` (turn on branch protection in GitHub: require a pull request and one review). Short-lived topic branches (`feature/frontend-counter-redesign`) are fine; open the pull request into the long-lived feature branch or into `develop`. Update your branch from `develop` before opening a pull request (merge, do not force-push shared branches).

## Boundaries (so the two of you rarely touch the same files)
- Developer 1 owns `frontend/src/app/**/page.tsx`, `frontend/src/components`, `frontend/src/lib`, `frontend/public`.
- Developer 2 owns `backend/`, `frontend/src/app/api/**`, `docs/openapi.yaml`, `e2e/api-contract.mjs`.
- `shared/` is shared: any change needs `npm test` and a review from the other developer.
- API changes: edit `docs/openapi.yaml` and the contract test **first** in a small pull request; the frontend then builds against the contract.

## Before every pull request
`npm run typecheck` and `npm test`; `npm run build && npm run test:api` for API changes; `npm run test:e2e` for flow changes; `npm run audit:ui` for UI changes. Follow `CLAUDE.md` (non-negotiables and UI rules). Never commit `.env`, `certs/`, `data/`, `node_modules/`, datasets, caches or model files.
