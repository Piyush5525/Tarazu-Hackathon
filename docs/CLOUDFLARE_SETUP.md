# Set up the relay on Cloudflare

You need this only to run **your own** relay. The project already has a test relay, and the app knows its address:

`https://tarazu-sync-relay.tarazu-sync-relay.workers.dev`

You need a free Cloudflare account and Node.js 24. No domain and no payment card.

## Windows, step by step

Run these in PowerShell from the project folder.

```powershell
npm install
npm ci --prefix cloud/relay
cd cloud/relay
npm run login
```

A browser window opens. Sign in and allow access. **Never paste an API token into a chat or a file.**

```powershell
npm run db:create
npx wrangler d1 create tarazu-backup
```

The first database holds letters, the second locked backups. Copy each `database_id` into its place in `wrangler.jsonc`. They are names, not secrets.

```powershell
npm run db:migrate
npm run deploy
```

The address of your relay is printed. On a new account Cloudflare also asks for, or picks, a `workers.dev` name, and the secure address can take some minutes to start working.

If your database is not in Seoul, change `placement` in `wrangler.jsonc` to a region near it, or remove it. `npx wrangler d1 execute tarazu-sync-relay --remote --json --command "SELECT 1"` shows the place as `served_by_colo`.

## Check it

```powershell
curl.exe https://YOUR-RELAY/health
npm run smoke -- https://YOUR-RELAY
```

The second command runs the worst case with three made-up phones and cleans up after itself.

## Use it in the app

On the owner's phone: **More**, **Phones & backup**, switch on the internet connection. To use your own relay, open **Use another address** and type it. To build the app with your address, set `NEXT_PUBLIC_RELAY_URL` before `npm run build`.

## Go back to an earlier version

```powershell
npx wrangler deployments list
npx wrangler rollback VERSION-ID
```

This changes only the code, not the letters. The database can be put back to a moment in the last 7 days:

```powershell
npx wrangler d1 time-travel info tarazu-sync-relay
npx wrangler d1 time-travel restore tarazu-sync-relay --timestamp=2026-12-24T10:00:00Z
```

Going back is safe for the shops: phones send again what the relay no longer has.

## Stop it

An owner can switch the internet connection off, and the relay forgets that shop. To remove the relay for everybody, delete the Worker and its databases `tarazu-sync-relay` and `tarazu-backup` in the Cloudflare dashboard. The phones keep all entries and go on working, but **every shop's internet backup is gone for good**.

## Try it on your own computer first

```powershell
npm run dev
```

This starts the relay on `http://127.0.0.1:8799` with a local database and needs no account.

## Test on two real Android phones

**Nobody has done this yet.** Use a made-up shop.

1. Open the [public app](PUBLIC_DEPLOYMENT_GUIDE.md) on both phones and install it.
2. Owner's phone: write the shop's name and yours, press **Start my shop**. Add Maggi, 100 at ₹20, and Raju, who owes ₹1,000.
3. Owner's phone: **More**, **Phones & backup**, switch on the internet connection, **Add a helper far away**.
4. Turn **Wi-Fi off** on the helper's phone and use mobile data, so the phones cannot meet locally. Scan the code, or type it.
5. Compare the 6-digit number on both phones. Then say yes.
6. Put both phones in flight mode. Owner: sell 10 for cash, add 50, take ₹300 from Raju. Helper: sell 20 for cash and 5 on credit to Raju.
7. Close both apps completely. Open them again, still in flight mode. The entries must be there.
8. Helper online. Wait for "sent, waiting for the owner's phone". Flight mode on again.
9. Owner online. Stock must become **115** and Raju **₹800**. Flight mode on again.
10. Helper online. It must show the same figures.
11. Press **Sync now** ten times on both. Nothing may change.
12. Remove the helper's phone, and check that it is told.
13. Leave both phones locked for an hour. Note how long the next sync takes after opening, and the battery used.

Write down the phone models, Android and Chrome versions, and anything that differs.
