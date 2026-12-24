# Tarazu interactive showcase

A page about how Tarazu works, separate from the app. It has no login, calls no server and holds no real shop data.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="assets/animations/banner-still.webp"><img src="assets/animations/banner.webp" width="1000" alt="Tarazu in solid 3D letters. The T is a golden weighing balance with a phone in each pan."></picture>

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

<picture><source media="(prefers-reduced-motion: reduce)" srcset="assets/animations/layers-still.webp"><img src="assets/animations/layers.webp" width="820" alt="Six floating 3D floors: people, screens, shop rules, intelligence, storage on the phone, and sync."></picture>

## GitHub Pages

[The workflow](../../.github/workflows/showcase-pages.yml) publishes the page when this folder changes on `main`, or when someone runs it from the **Actions** tab. It does not touch the app. The page is public.

It is live at <https://piyush5525.github.io/Tarazu-Hackathon/>. A copy of the repository needs one setting, once: **Settings**, then **Pages**, then **Source: GitHub Actions**. GitHub does not let a workflow switch this on by itself.

Only the page, its script, its style sheet, its fonts and the project's own screenshots are published. [site.mjs](tools/site.mjs) copies them by name and stops if a file is missing, a path would not work under `/Tarazu-Hackathon/`, or something looks like a key.

## Change it

| Task | Command, from the repository root after `npm install` |
|---|---|
| Rebuild after a change in `src/` | `node docs/showcase/build.mjs` |
| Record the figures again | `npx tsx docs/showcase/tools/make-demo-data.mts` |
| Check links, paths and routes | `node docs/showcase/tools/check.mjs` |
| Check in Chrome at five sizes too | `node docs/showcase/tools/check.mjs --browser`. Set `SHOWCASE_URL` to check the published page instead |
| Record the README animations again | `node docs/showcase/tools/record.mjs` (also needs Python with Pillow). Add names to record only those, such as `banner` or `icon-tara`. `GPU=1` is much faster |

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
