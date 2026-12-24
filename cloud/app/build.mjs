// Builds the public app: the same screens as the shop computer serves, as plain files for Cloudflare (cloud/app/site).
// It has no API, no database and no server code. Run from the project root: npm run build:public
import { spawnSync } from "node:child_process"; import crypto from "node:crypto"; import fs from "node:fs"; import path from "node:path";
const SITE = "cloud/app/site", WORK = ".public-build", front = WORK + "/frontend", run = (cmd, args, env) => { const r = spawnSync(process.execPath, [cmd, ...args], { stdio: "inherit", env: { ...process.env, ...env } }); if (r.status) process.exit(r.status ?? 1); };
const git = (...a) => spawnSync("git", a, { encoding: "utf8" }).stdout.trim();
const commit = git("rev-parse", "--short=12", "HEAD"), dirty = git("status", "--porcelain", "--", "frontend", "shared", "package-lock.json", "cloud/app") !== "";
const id = process.env.TARAZU_BUILD_ID || (dirty ? `${commit}-${Date.now().toString(36)}` : commit);
const env = { NEXT_PUBLIC_TARAZU_HOST: "phone", NEXT_PUBLIC_TARAZU_BUILD: id, TARAZU_BUILD_ID: id, NEXT_TELEMETRY_DISABLED: "1" };
run("frontend/scripts/prep-barcode.mjs", [], env);
// A copy of the source without the API: an export always writes over "frontend/.next", which the shop computer may be serving right now.
fs.rmSync(WORK, { recursive: true, force: true }); // only ever this script's own folder
const skip = /(^|\/)(node_modules|\.next[^/]*|out|tests|bench|sim|examples|results|notebooks)(\/|$)|\.ipynb$|^frontend\/src\/app\/api(\/|$)/;
for (const d of ["frontend", "shared", "Tarazu_ML/System_A"]) fs.cpSync(d, path.join(WORK, d), { recursive: true, filter: (f) => !skip.test(f.split(path.sep).join("/")) });
fs.rmSync(front + "/public/sw.js", { force: true });
fs.appendFileSync(front + "/src/app/globals.css", '\n@source "../**/*.{ts,tsx}";\n'); // this folder is git-ignored, which Tailwind would otherwise respect
run("node_modules/next/dist/bin/next", ["build", front], env);

const out = front + "/out"; if (!fs.existsSync(out + "/counter.html")) { console.error("the export has no counter.html"); process.exit(1); }
fs.rmSync(SITE, { recursive: true, force: true }); fs.mkdirSync(SITE, { recursive: true });
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]), posix = (p) => p.split(path.sep).join("/");
// ONLY these kinds of files are published. Anything else in the output (Next's own build notes, a stray backup) stays here.
const OK = [/^[a-z0-9-]+(\/[a-z0-9-]+)*\.(html|txt)$/, /^_next\/static\/.+\.(js|css|woff2)$/, /^images\/.+\.(svg|png|webp|jpg|ico|webm|mp4)$/, /^barcode\/(LICENSE\.txt|zxing\.js|zxing_reader\.wasm)$/, /^data\/(LICENSE_AND_SOURCE\.txt|catalogue\.manifest\.json|india_catalogue\.json\.gz)$/, /^licenses\/.+\.(txt|md|html)$/, /^templates\/.+\.(xlsx|csv)$/, /^manifest\.webmanifest$/];
const left = [];
for (const f of walk(out)) { const rel = posix(path.relative(out, f)); if (OK.some((r) => r.test(rel))) { fs.mkdirSync(path.dirname(path.join(SITE, rel)), { recursive: true }); fs.copyFileSync(f, path.join(SITE, rel)); } else left.push(rel); }

// A strict content policy: the page may run only this site's own files and the small start-up scripts Next wrote into this very page (by hash).
for (const f of walk(SITE).filter((x) => x.endsWith(".html"))) {
  let h = fs.readFileSync(f, "utf8"); const hashes = new Set();
  for (const m of h.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)) hashes.add(`'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`);
  // connect-src https: an owner may use his own relay. Nothing else may be loaded from another site
  const csp = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' ${[...hashes].join(" ")}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self' https:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'`;
  h = h.replace(/<head>/, `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`); fs.writeFileSync(f, h);
}
fs.writeFileSync(path.join(SITE, "_headers"), `/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Content-Security-Policy: frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(self), microphone=(self), geolocation=(), payment=(), usb=()
  Strict-Transport-Security: max-age=31536000
/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
/sw.js
  Cache-Control: no-cache
/data/*
  Cache-Control: no-cache, no-transform
`);
run("frontend/scripts/gen-sw.mjs", [], { ...env, TARAZU_FLAT: SITE, TARAZU_FRONT: front });
fs.writeFileSync(path.join(SITE, "version.json"), JSON.stringify({ build: id }) + "\n");
const files = walk(SITE), big = files.filter((f) => fs.statSync(f).size > 5e6); if (big.length) { console.error("unexpectedly large:", big); process.exit(1); }
const text = files.filter((f) => /\.(html|js|txt|json|css)$/.test(f)); for (const f of text) if (/BEGIN [A-Z ]*PRIVATE KEY|CLOUDFLARE_API_TOKEN|SMTP_PASS|[A-Z]:\\Users\\/.test(fs.readFileSync(f, "utf8"))) { console.error("something private in", f); process.exit(1); }
console.log(`public app: ${files.length} files, ${(files.reduce((n, f) => n + fs.statSync(f).size, 0) / 1e6).toFixed(1)} MB, build ${id}\n  not published: ${left.filter((x) => !/^(cache|server|trace|types|diagnostics)/.test(x)).slice(0, 25).join(", ")}`);
