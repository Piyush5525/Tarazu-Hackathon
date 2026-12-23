// Offline voice packs, served by the shop computer to the phones on its Wi-Fi (or by wherever the app itself is served).
//   GET /speech-packs/index.json          -> { version: "tarazu.speech-index/1", packs: [manifest, ...] }  (each file gets its download url)
//   GET /speech-packs/<id>@<ver>/<file>    -> the file, with HTTP Range support so an interrupted download resumes
// Packs are folders built by tools/asr/build-speech-pack.mjs under TARAZU_SPEECH_PACKS (default <data dir>/speech-packs). Read-only:
// nothing is uploaded here, and only files named in that pack's manifest.json are ever served. Weights are never in Git.
import fs from "node:fs"; import path from "node:path";

const NAME = /^[a-z0-9][a-z0-9._-]{2,63}@[0-9A-Za-z._-]{1,32}$/, REL = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
let cache = { at: 0, dir: "", packs: [] };

function readPacks(dir) {
  if (cache.dir === dir && Date.now() - cache.at < 10_000) return cache.packs;
  const packs = [];
  let names = []; try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && NAME.test(d.name)).map((d) => d.name); } catch { /* no packs folder */ }
  for (const n of names.sort()) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, n, "manifest.json"), "utf8"));
      if (m?.version !== "tarazu.langpack/1" || `${m.id}@${m.packVersion}` !== n || !Array.isArray(m.files)) continue;
      // only files that exist with exactly the manifest's size are offered; the phone re-checks every SHA-256 anyway
      if (!m.files.every((f) => typeof f.path === "string" && REL.test(f.path) && !f.path.split("/").includes("..") && fs.statSync(path.join(dir, n, f.path), { throwIfNoEntry: false })?.size === f.bytes)) continue;
      packs.push({ ...m, files: m.files.map((f) => ({ ...f, url: `/speech-packs/${n}/${f.path}` })) });
    } catch { /* a damaged pack is not offered */ }
  }
  cache = { at: Date.now(), dir, packs };
  return packs;
}

/** returns true when the request was a voice-pack request and has been answered */
export function serveSpeechPacks(req, res, dir) {
  const url = (req.url || "").split("?")[0];
  if (!url.startsWith("/speech-packs/")) return false;
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }); res.end(); return true; }
  const common = { "cache-control": "no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" };
  if (url === "/speech-packs/index.json") {
    const body = JSON.stringify({ version: "tarazu.speech-index/1", packs: readPacks(dir) });
    res.writeHead(200, { ...common, "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body) }); res.end(req.method === "HEAD" ? undefined : body); return true;
  }
  const rest = decodeURIComponent(url.slice("/speech-packs/".length)), slash = rest.indexOf("/");
  const name = rest.slice(0, slash), rel = rest.slice(slash + 1);
  const pack = slash > 0 && NAME.test(name) && REL.test(rel) ? readPacks(dir).find((p) => `${p.id}@${p.packVersion}` === name) : null;
  const f = pack?.files.find((x) => x.path === rel);
  if (!f) { res.writeHead(404, common); res.end(); return true; }
  const full = path.join(dir, name, rel), size = f.bytes;
  const type = rel.endsWith(".json") ? "application/json" : rel.endsWith(".wasm") ? "application/wasm" : rel.endsWith(".txt") ? "text/plain; charset=utf-8" : "application/octet-stream";
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
  if (req.headers.range && !m) { res.writeHead(416, { ...common, "content-range": `bytes */${size}` }); res.end(); return true; }
  const start = m ? Number(m[1]) : 0, end = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end || start >= size) { res.writeHead(416, { ...common, "content-range": `bytes */${size}` }); res.end(); return true; }
  const h = { ...common, "content-type": type, "accept-ranges": "bytes", "content-length": end - start + 1 };
  if (m) res.writeHead(206, { ...h, "content-range": `bytes ${start}-${end}/${size}` }); else res.writeHead(200, h);
  if (req.method === "HEAD") { res.end(); return true; }
  fs.createReadStream(full, { start, end }).on("error", () => res.destroy()).pipe(res);
  return true;
}
