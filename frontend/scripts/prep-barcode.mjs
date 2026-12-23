// Copies the barcode decoder (WebAssembly) and the public product catalogue into public/ so the shop server serves them and the service worker
// precaches them. Nothing is fetched from the internet at run time. Runs before dev and build.
import fs from "node:fs"; import zlib from "node:zlib"; import path from "node:path"; import crypto from "node:crypto";
const cp = (from, to) => { if (!fs.existsSync(from)) throw new Error("missing " + from + " (run npm install, and keep Tarazu_ML/System_C/C3_Product_Catalogue/extracted)"); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); return fs.statSync(to).size; };
// the barcode decoder itself is committed in public/barcode (zxing-wasm, MIT); only the catalogue is copied here
if (!fs.existsSync("frontend/public/barcode/zxing_reader.wasm")) throw new Error("missing frontend/public/barcode/zxing_reader.wasm");
const wasm = fs.statSync("frontend/public/barcode/zxing_reader.wasm").size;
const cat = "Tarazu_ML/System_C/C3_Product_Catalogue/extracted";
const gz = cp(`${cat}/india_catalogue.json.gz`, "frontend/public/data/india_catalogue.json.gz");
cp(`${cat}/LICENSE_AND_SOURCE.txt`, "frontend/public/data/LICENSE_AND_SOURCE.txt");
const sha = crypto.createHash("sha256").update(fs.readFileSync("frontend/public/data/india_catalogue.json.gz")).digest("hex");
const json = zlib.gunzipSync(fs.readFileSync("frontend/public/data/india_catalogue.json.gz")); // the app compares THIS hash with what is installed on the phone
const contentSha256 = crypto.createHash("sha256").update(json).digest("hex");
fs.writeFileSync("frontend/public/data/catalogue.manifest.json", JSON.stringify({ file: "india_catalogue.json.gz", gzipSha256: sha, bytesGz: gz, contentSha256, rows: JSON.parse(json.toString("utf8")).rows.length, schema: "tarazu.public_catalogue/1", licence: "ODbL-1.0", note: "Public reference data only. Contains data from Open Food Facts (https://openfoodfacts.org), available under the Open Database License." }, null, 1));
console.log(`barcode assets ready: decoder ${(wasm / 1e3).toFixed(0)} KB, catalogue ${(gz / 1e3).toFixed(0)} KB gzip (public/barcode, public/data)`);
