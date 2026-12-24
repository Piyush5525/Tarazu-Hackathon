// Collects the public website: the page and only the files it uses. Anything not on the list below stops the build.
//   node docs/showcase/tools/site.mjs _site
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const from = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), to = process.argv[2]; if (!to) throw new Error("say where to put it, for example: _site");
if (fs.existsSync(to) && fs.readdirSync(to).length) throw new Error(to + " is not empty");
const ALLOW = /^(index\.html|THIRD_PARTY\.txt|src\/styles\.css|app\/(main|chunk-\w+|scenes-\w+)\.js|assets\/originals\/[a-z-]+\.webp|assets\/fonts\/[\w-]+\.(woff2|txt))$/;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(from).map((f) => path.relative(from, f).split(path.sep).join("/")).filter((f) => ALLOW.test(f)), has = new Set(files);
for (const f of files) { fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true }); fs.copyFileSync(path.join(from, f), path.join(to, f)); }
// every address the page and its style sheet name must be in the copy, relative, and inside the site
const bad = [], see = (u, base) => { if (/^(https?:|data:|mailto:|#)/.test(u)) return; if (u.startsWith("/")) return void bad.push(`${u} does not work under /Tarazu-Hackathon/`); const f = path.posix.normalize(path.posix.join(base, u.split(/[?#]/)[0])); if (!has.has(f)) bad.push(`${f} is missing`); };
const text = (f) => fs.readFileSync(path.join(to, f), "utf8");
for (const m of text("index.html").matchAll(/(?:src|href)="([^"]+)"/g)) see(m[1], ""); for (const m of text("src/styles.css").matchAll(/url\(["']?([^"')]+)/g)) see(m[1], "src");
for (const f of files.filter((x) => x.endsWith(".js"))) for (const m of text(f).matchAll(/["'`](\.\/(?:chunk|scenes)-[\w-]+\.js)["'`]/g)) see(m[1], "app");
for (const f of files.filter((x) => /\.(js|html|css)$/.test(x))) if (/(BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|[A-Za-z]:\\Users\\)/.test(text(f))) bad.push(`${f} looks like it holds something private`);
const size = files.reduce((a, f) => a + fs.statSync(path.join(to, f)).size, 0); if (size > 20e6) bad.push(`the site is ${Math.round(size / 1e6)} MB`);
if (bad.length) { console.error("PROBLEMS\n- " + bad.join("\n- ")); process.exit(1); } console.log(files.join("\n") + `\n${files.length} files, ${Math.round(size / 1024)} KB`);
