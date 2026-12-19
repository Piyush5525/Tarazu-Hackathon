// Local HTTPS for the shop computer: a private CA (installed once on each phone) + a server certificate whose names match this laptop's address.
// Usage: npm run cert [-- extra.host.or.ip ...]. Re-run when the laptop's IP changes; the CA (and so phone trust) is kept.
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const openssl = [process.env.OPENSSL, "openssl", "C:/Program Files/Git/usr/bin/openssl.exe", "C:/Program Files/OpenSSL-Win64/bin/openssl.exe"].filter(Boolean).find((c) => { try { execFileSync(c, ["version"], { stdio: "ignore" }); return true; } catch { return false; } });
if (!openssl) { console.error("openssl not found. Install Git for Windows (includes openssl) or set OPENSSL to its path."); process.exit(1); }
const dir = "certs"; fs.mkdirSync(dir, { recursive: true });
const run = (...a) => execFileSync(openssl, a, { stdio: "pipe", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
const ca = path.join(dir, "tarazu-ca");
if (!fs.existsSync(ca + ".key")) {
  run("req", "-x509", "-newkey", "rsa:3072", "-nodes", "-keyout", ca + ".key", "-out", ca + ".crt", "-days", "3650", "-subj", "/CN=Tarazu local shop CA", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign");
  console.log("Created CA", ca + ".crt");
}
const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
const extra = process.argv.slice(2);
const names = [...new Set(["localhost", os.hostname(), ...extra.filter((x) => !/^\d+\.\d+\.\d+\.\d+$/.test(x))])];
const addrs = [...new Set(["127.0.0.1", ...ips, ...extra.filter((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x))])];
const san = [...names.map((n) => `DNS:${n}`), ...addrs.map((a) => `IP:${a}`)].join(",");
const cfg = path.join(dir, "leaf.cnf");
fs.writeFileSync(cfg, `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=Tarazu shop server\n[ext]\nsubjectAltName=${san}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, "server.key"), "-out", path.join(dir, "server.csr"), "-config", cfg);
run("x509", "-req", "-in", path.join(dir, "server.csr"), "-CA", ca + ".crt", "-CAkey", ca + ".key", "-CAcreateserial", "-out", path.join(dir, "server.pem"), "-days", "397", "-extfile", cfg, "-extensions", "ext");
const fp = run("x509", "-in", ca + ".crt", "-noout", "-fingerprint", "-sha256").toString().trim();
console.log(`Server certificate for: ${san}\nCA ${fp}\nOn each phone: open https://<laptop-ip>:3443/ca.crt , install it (Settings > Security > Install certificate > CA), and check the fingerprint above matches.`);
