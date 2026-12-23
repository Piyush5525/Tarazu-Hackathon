// Bundles the showcase with esbuild (already installed with the project's dev tools). No CDN, no new dependency.
//   node docs/showcase/build.mjs
import { build } from "esbuild";
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), out = path.join(here, "app");
fs.rmSync(out, { recursive: true, force: true });
const r = await build({ entryPoints: [path.join(here, "src/main.js"), path.join(here, "src/render.js")], outdir: out, bundle: true, format: "esm", splitting: true, minify: true, target: "es2022", chunkNames: "[name]-[hash]", legalComments: "none", metafile: true, banner: { js: "/* Tarazu showcase. Source: docs/showcase/src. Includes three.js (MIT): see THIRD_PARTY.txt */" } });
for (const [f, o] of Object.entries(r.metafile.outputs)) console.log(path.basename(f), Math.round(o.bytes / 1024) + " KB");
