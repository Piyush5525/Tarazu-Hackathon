// HTTPS path of the shop server, without a phone: private CA + server certificate, /ca.crt download, certificate verification stays ON.
// Run:  npm run cert && npm run build && node e2e/https-check.mjs
import fs from "node:fs"; import https from "node:https"; import os from "node:os"; import path from "node:path"; import { spawn } from "node:child_process";
if (!fs.existsSync("certs/server.pem") || !fs.existsSync("certs/tarazu-ca.crt")) { console.log("SKIPPED: run `npm run cert` first (certs/ is git-ignored)"); process.exit(0); }
const PORT = 3572, dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-https-"));
const p = spawn(process.execPath, ["backend/server.mjs"], { env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", TARAZU_DATA_DIR: dir, NODE_ENV: "production", TARAZU_HTTP: "" }, stdio: ["ignore", "pipe", "pipe"] });
let out = ""; await new Promise((res, rej) => { p.stdout.on("data", (d) => { out += d; if (out.includes("listening")) res(); }); p.stderr.on("data", (d) => (out += d)); setTimeout(() => rej(new Error("timeout\n" + out)), 60000); });
const get = (opts, p2) => new Promise((res) => https.get({ host: "localhost", port: PORT, path: p2, ...opts }, (r) => { let b = ""; r.on("data", (d) => (b += d)); r.on("end", () => res({ s: r.statusCode, b })); }).on("error", (e) => res({ err: e.code || e.message })));
let failed = 0; const ok = (c, m) => { if (!c) failed++; console.log(c ? "  ok  " : "  FAIL:", m); };
try {
  ok(/https:\/\/localhost/.test(out), "server announces https:// when certs/ exist");
  const ca = fs.readFileSync("certs/tarazu-ca.crt");
  const a = await get({ ca }, "/api/health"); ok(a.s === 200 && JSON.parse(a.b).ok === true, "health over HTTPS with the private CA trusted");
  const b = await get({}, "/api/health"); ok(!!b.err && /CERT|SELF|UNABLE/.test(b.err), `without the CA the certificate is REJECTED (verification is on): ${b.err}`);
  const c = await get({ ca }, "/ca.crt"); ok(c.s === 200 && c.b.includes("BEGIN CERTIFICATE"), "/ca.crt serves the CA (public part only)");
  const k = await get({ ca }, "/ca.key"); ok(k.s !== 200 || !k.b.includes("PRIVATE KEY"), "CA private key is not downloadable");
  const s = await get({ ca }, "/certs/server.key"); ok(s.s !== 200 || !s.b.includes("PRIVATE KEY"), "server private key is not downloadable");
} finally { p.removeAllListeners("exit"); p.kill(); }
console.log(failed ? `\nHTTPS CHECK FAILED (${failed})` : "\nHTTPS CHECK PASSED"); process.exit(failed ? 1 : 0);
