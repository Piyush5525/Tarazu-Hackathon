# Tarazu interactive showcase

A page about how Tarazu works, separate from the app. It has no login, calls no server and holds no real shop data.

<picture>
<source media="(prefers-reduced-motion: reduce)" srcset="assets/animations/hero.jpg">
<img src="assets/animations/hero.webp" width="1000" alt="A golden balance holds two phones showing real Tarazu screens. It tips when one phone goes offline and levels when both hold the same entries.">
</picture>

## Open it

You need Node.js. There is nothing to install.

```
node docs/showcase/serve.mjs
```

Open `http://localhost:4173`. To use another port in PowerShell: `$env:PORT=5000; node docs/showcase/serve.mjs`.

Opening `index.html` directly from the folder does not work, because browsers block scripts loaded that way.

## What is on it

| Section | What you can do |
|---|---|
| Opening | Take a phone offline and watch the 3D balance tip, then level again |
| The app itself | Turn a 3D phone and computer, and switch between real screens |
| Where everything runs | Scroll through a 3D shop with the phones, ledger, engines and shop computer |
| One sale, six steps | Watch one entry travel from a tap to both phones |
| Six floors, one app | Choose a floor or drag to turn the model |
| Architecture map | Pan, zoom, drag, close groups, go full screen, and read about 34 parts |
| Follow a transaction | Play eight operations step by step |
| When the network goes away | Replay seven offline and conflict situations |
| Tara | Replay eight sentences, typed or spoken |
| Forecasts and barcodes | Follow each pipeline, with a batch example |
| Pages and endpoints | Search 14 pages and 37 endpoints |
| Tests | See results and what is not proven yet |

The balances, stock and Tara's replies were recorded by running the real ledger, server and assistant code with a made-up shop. The descriptions of each step are written by hand.

<picture>
<source media="(prefers-reduced-motion: reduce)" srcset="assets/animations/shop.jpg">
<img src="assets/animations/shop.webp" width="1000" alt="A 3D model of the shop: engines and the ledger stand on the owner's phone, and entries travel through the shop computer to the helper's phone.">
</picture>

## Put it online with GitHub Pages

The workflow is ready in [github-pages-workflow.yml](github-pages-workflow.yml), but it is switched off until you move it.

1. Copy that file to `.github/workflows/showcase-pages.yml` and push it.
2. On GitHub, open **Settings**, then **Pages**, and set the source to **GitHub Actions**.
3. Open **Actions**, choose **Showcase on GitHub Pages**, and select **Run workflow**.

The page will then be public at the address GitHub shows. Only this folder is published.

## Change it

| Task | Command, from the repository root after `npm install` |
|---|---|
| Rebuild after a change in `src/` | `node docs/showcase/build.mjs` |
| Record the figures again | `npx tsx docs/showcase/tools/make-demo-data.mts` |
| Check links, paths and routes | `node docs/showcase/tools/check.mjs` |
| Check in Chrome at five sizes too | `node docs/showcase/tools/check.mjs --browser` |
| Record the README animations again | `node docs/showcase/tools/record.mjs` (also needs Python with Pillow). Add a name to record one: `banner`, `workflow`, `layers`, `sync3d`, `hero` or `shop`. `GPU=1` is much faster |

Rebuild and commit the `app/` folder with your change.

## Images

Only the project's own images are used. They were made smaller, and nothing in them was changed.

| Copy in `assets/originals` | Made from |
|---|---|
| `logo.webp` | `frontend/public/images/icon-512.png` |
| `phone-*.webp` (13 screens) | `docs/previews/android` |
| `windows-*.webp` (4 screens) | `docs/previews/web` |
| `mac-*.webp` (4 screens) | `docs/previews/mac` |

Everything else is drawn in code: the banner letters, balance, workflow, floors, phones, computers, shop model, map, charts and icons. The previews in `assets/animations` show only those drawings and the images above. No image, texture, model or font is loaded from another site.

The scan screen is not used, because its camera picture was a drawn test pack.

## Files

`index.html` is the page and `src/` is the source. `app/` is the built script. `render.html` is only used to record the animations. three.js is bundled inside it, and its notice is in [THIRD_PARTY.txt](THIRD_PARTY.txt).
