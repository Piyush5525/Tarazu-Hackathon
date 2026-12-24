# The public app

**https://tarazu-app.tarazu-sync-relay.workers.dev**

Open it on a phone, choose **Install app** in Chrome's menu, and start a shop. No computer, account or payment is needed.

## What runs where

| Part | Where | Holds |
|---|---|---|
| App | Cloudflare Worker `tarazu-app`, plain files only | Nothing about any shop |
| Relay | Cloudflare Worker `tarazu-sync-relay` | Rules only |
| Letters | D1 `tarazu-sync-relay` | Sealed letters between a shop's phones |
| Backups | D1 `tarazu-backup` | Locked backups |
| 3D showcase | GitHub Pages | A demo page |
| The shop's book | **The owner's phone** | Everything |

```mermaid
flowchart LR
  A[tarazu-app<br/>plain files] -->|once, then on each update| P1[Owner's phone<br/>the book]
  A --> P2[Helper's phone]
  P1 <-->|sealed letters| R[tarazu-sync-relay]
  P2 <-->|sealed letters| R
  R --- D1[(Letters)]
  R --- D2[(Locked backups)]
```

Voice packs are **not** in the public app, because their licences are still open. Tara works by typing.

## Publish by hand

```powershell
npm ci
npm ci --prefix cloud/relay
npm run build:public
cd cloud/app
..\relay\node_modules\.bin\wrangler deploy
```

The build writes only known kinds of files to `cloud/app/site`, and stops if it finds a private key, a token or a Windows user folder in them. Commit first: the build number is the commit.

For the relay see [CLOUDFLARE_SETUP.md](CLOUDFLARE_SETUP.md). When both change, publish the relay first.

## Publish by itself after a push to `main`

The workflow [`deploy-app.yml`](../.github/workflows/deploy-app.yml) is ready but does nothing until you save two secrets:

1. In Cloudflare: **My Profile**, **API Tokens**, **Create Token**, template **Edit Cloudflare Workers**. Limit it to your account.
2. In GitHub: **Settings**, **Secrets and variables**, **Actions**, **New repository secret**. Save `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Never paste the token anywhere else. It publishes only when the type check and the sync and shop tests pass. The relay is never published automatically.

## Check it

```powershell
curl.exe https://tarazu-app.tarazu-sync-relay.workers.dev/version.json
curl.exe https://tarazu-sync-relay.tarazu-sync-relay.workers.dev/health

$env:APP_URL="https://tarazu-app.tarazu-sync-relay.workers.dev"
$env:RELAY_URL="https://tarazu-sync-relay.tarazu-sync-relay.workers.dev"
npm run test:e2e:closed-app
npm run test:e2e:recovery
npm run test:e2e:remote
```

They use invented shops and have the relay forget them afterwards.

## Updates

A phone fetches a new version when it is opened with internet. The shop's book is stored apart from the app's files and is not touched. The version before is kept for one more update, so an open page does not break.

## Go back

```powershell
cd cloud/app
..\relay\node_modules\.bin\wrangler deployments list
..\relay\node_modules\.bin\wrangler rollback VERSION-ID
```

## Problems

| You see | Do |
|---|---|
| No **Install app** in the menu | Use Chrome, not the browser inside another app |
| The page does not open offline | Open it once with internet and wait a few seconds |
| The shop is gone after clearing Chrome's data | The book was stored there. Bring it back with the recovery code |
| "Waiting for internet" though there is internet | Press **Sync now**. If it stays, check `/health` |

The name `tarazu-sync-relay` in both addresses is the Cloudflare account's `workers.dev` name. A domain of your own would replace it; that costs money and is your decision.
