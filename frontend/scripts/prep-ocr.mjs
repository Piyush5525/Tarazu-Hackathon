// Copies the OCR engine and language packs from node_modules into public/ocr so the scanner is served by the shop computer
// (no CDN, nothing leaves the LAN). Runs before every build. The phone downloads these only when the user taps "Get scanner".
import fs from "node:fs"; import path from "node:path";
const out = "frontend/public/ocr"; fs.mkdirSync(path.join(out, "lang"), { recursive: true });
const cp = (from, to) => { if (!fs.existsSync(from)) throw new Error("missing " + from + " (run npm install)"); fs.copyFileSync(from, path.join(out, to)); };
cp("node_modules/tesseract.js/dist/tesseract.min.js", "tesseract.min.js");
cp("node_modules/tesseract.js/dist/worker.min.js", "worker.min.js");
cp("node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js", "core-simd.wasm.js");
cp("node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js", "core-basic.wasm.js");
for (const l of ["eng", "hin", "ben"]) cp(`node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `lang/${l}.traineddata.gz`);
console.log("ocr assets ready in " + out + " (" + (fs.readdirSync(out, { recursive: true }).map((f) => path.join(out, f)).filter((f) => fs.statSync(f).isFile()).reduce((a, f) => a + fs.statSync(f).size, 0) / 1e6).toFixed(1) + " MB total; each phone downloads about 7 MB: one engine + chosen languages)");
