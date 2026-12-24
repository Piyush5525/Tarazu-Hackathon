// A tiny local server for the showcase. Needs Node only, no install:  node docs/showcase/serve.mjs   then open http://localhost:4173
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import { fileURLToPath } from "node:url";
const root = process.env.SITE ? path.resolve(process.env.SITE) : path.dirname(fileURLToPath(import.meta.url)), port = Number(process.env.PORT || 4173), base = process.env.BASE || "/";
const TYPE = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml" };
http.createServer((q, s) => {
  let p; try { p = decodeURIComponent(q.url.split("?")[0]); } catch { s.writeHead(400); return s.end(); } if (!p.startsWith(base)) { s.writeHead(404); return s.end("Not found"); } p = p.slice(base.length); if (!p || p.endsWith("/")) p += "index.html";
  const f = path.resolve(root, p); if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { s.writeHead(404); return s.end("Not found"); }
  s.writeHead(200, { "content-type": TYPE[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-cache" }); fs.createReadStream(f).pipe(s);
}).listen(port, "127.0.0.1", () => console.log(`Tarazu showcase: http://localhost:${port}${base}`));
