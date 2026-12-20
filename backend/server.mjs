// One persistent server for the whole shop: Next.js app + sync API + SQLite, over HTTPS when certs/ exist.
// npm run serve   (after npm run build)        PORT=3443 HOST=0.0.0.0 TARAZU_DATA_DIR=./data
import fs from "node:fs"; import http from "node:http"; import https from "node:https"; import path from "node:path"; import os from "node:os";
import next from "next";
const dev = process.argv.includes("--dev");
const port = Number(process.env.PORT || 3443), hostname = process.env.HOST || "0.0.0.0";
const cert = path.join("certs", "server.pem"), key = path.join("certs", "server.key");
const secure = fs.existsSync(cert) && fs.existsSync(key) && !process.env.TARAZU_HTTP;
const app = next({ dev, hostname: "localhost", port, dir: path.resolve("frontend") });
await app.prepare();
const handle = app.getRequestHandler();
const onReq = (req, res) => {
  if (req.url === "/ca.crt" && fs.existsSync("certs/tarazu-ca.crt")) { res.writeHead(200, { "content-type": "application/x-x509-ca-cert", "content-disposition": "attachment; filename=tarazu-ca.crt" }); return fs.createReadStream("certs/tarazu-ca.crt").pipe(res); }
  return handle(req, res);
};
const srv = secure ? https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, onReq) : http.createServer(onReq);
srv.listen(port, hostname, () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
  const proto = secure ? "https" : "http";
  console.log(`Tarazu ${dev ? "(dev) " : ""}listening on ${proto}://localhost:${port}`);
  for (const ip of ips) console.log(`  phones on this Wi-Fi: ${proto}://${ip}:${port}`);
  console.log(`  data: ${path.resolve(process.env.TARAZU_DATA_DIR || "data")}${secure ? "" : "  (HTTP only: phones need HTTPS to install the app; run npm run cert)"}`);
});
