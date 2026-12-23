// Build an offline voice pack (tarazu.langpack/1) for the phones, from model files you already have on this computer.
//
//   node tools/asr/build-speech-pack.mjs --lang hi --model <indicconformer_hi_int8.onnx> --vocab <vocab.json> --out <packs dir>
//        [--pack-version 1] [--license-reviewed-by "<your name>"] [--expect-sha256 <hex>]
//
// Writes <packs dir>/indicconformer-hi-int8@<version>/ with model.onnx, vocab.json, contract.json, the ONNX Runtime Web WebAssembly binary
// this app is built with, NOTICE.txt (attribution, required by CC-BY-4.0) and manifest.json (size + SHA-256 of every file).
// Point the shop server at the packs dir (TARAZU_SPEECH_PACKS) and the phones can install it under More > Phones > Voice.
//
// Licence gate: a phone refuses to install a pack whose manifest says the licence was not reviewed. This tool sets reviewed=true ONLY when
// you pass --license-reviewed-by with your name, and records that name. Passing it is your statement that you read the terms in NOTICE.txt
// and docs/OFFLINE_VOICE_RELEASE_REPORT.md (section "Licences"), including the OPEN items. approvedForProduction always stays false.
// Nothing is downloaded by this tool. Weights never go into Git.
import crypto from "node:crypto"; import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const lang = arg("lang"), model = arg("model"), vocab = arg("vocab"), out = arg("out"), version = arg("pack-version", "1"), reviewer = arg("license-reviewed-by"), expect = arg("expect-sha256");
if (!["hi", "bn"].includes(lang) || !model || !vocab || !out) { console.error("usage: --lang hi|bn --model FILE --vocab FILE --out DIR [--pack-version 1] [--license-reviewed-by NAME] [--expect-sha256 HEX]"); process.exit(2); }
const RECORDED = { hi: "9ed9e7b0c0176dcb80401a89718add429093bdc44c36b2ecd3755c27dc92268a", bn: "b729c25426291a477dd4dac13a0c4628f19b76519b1b22607c407eca13b64179" };
const sha = (p) => new Promise((ok, no) => { const h = crypto.createHash("sha256"); fs.createReadStream(p).on("data", (b) => h.update(b)).on("end", () => ok(h.digest("hex"))).on("error", no); });

const req = createRequire(import.meta.url), ortDir = path.resolve(path.dirname(req.resolve("onnxruntime-web")), ".."), ortVersion = JSON.parse(fs.readFileSync(path.join(ortDir, "package.json"), "utf8")).version;
const wasm = path.join(ortDir, "dist", "ort-wasm-simd-threaded.wasm");
const modelSha = await sha(model);
if (expect && modelSha !== expect) { console.error(`model SHA-256 ${modelSha} is not the expected ${expect}`); process.exit(1); }
const provenance = modelSha === RECORDED[lang] ? "identical to the recorded B3 INT8 artefact" : "NOT the recorded B3 INT8 artefact (different SHA-256): parity must be re-measured";
const v = JSON.parse(fs.readFileSync(vocab, "utf8"));
if (!Array.isArray(v) || v.length !== 5632) { console.error(`vocabulary must be a list of 5632 tokens, got ${Array.isArray(v) ? v.length : typeof v}`); process.exit(1); }

const id = `indicconformer-${lang}-int8`, dir = path.join(out, `${id}@${version}`), tmp = dir + ".building";
fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
fs.copyFileSync(model, path.join(tmp, "model.onnx")); fs.copyFileSync(vocab, path.join(tmp, "vocab.json")); fs.copyFileSync(wasm, path.join(tmp, "ort-wasm-simd-threaded.wasm"));
fs.writeFileSync(path.join(tmp, "contract.json"), JSON.stringify({ schema: "tarazu.ctc-contract/1", model: "model.onnx", vocab: "vocab.json", sampleRate: 16000, frontend: { type: "indicconformer_logmel_v1" }, input: "audio_signal", lengthInput: "length", output: "logprobs", blank: 5632, runtime: { ortWeb: ortVersion } }, null, 1));
const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
// onnxruntime-web on npm ships no LICENSE file; this is the MIT licence of https://github.com/microsoft/onnxruntime/blob/main/LICENSE
const ortLicense = fs.existsSync(path.join(ortDir, "LICENSE")) ? fs.readFileSync(path.join(ortDir, "LICENSE"), "utf8") : `MIT License\n\nCopyright (c) Microsoft Corporation\n\n${MIT_BODY}`;
// The upstream model repositories say "license: mit" on their model cards but contain no LICENSE file and name no copyright holder
// (checked 2026-12-23 through the Hugging Face API). The standard MIT text is reproduced WITHOUT inventing a copyright line.
const upstreamMit = `MIT License\n\nCopyright holder: not named by the upstream repository (it has no LICENSE file); the model card names AI4Bharat as the publisher.\n\n${MIT_BODY}`;
fs.writeFileSync(path.join(tmp, "NOTICE.txt"), [
  `Tarazu offline voice pack ${id}@${version} (${lang === "hi" ? "Hindi" : "Bengali"}). EXPERIMENTAL, not approved for production.`, "",
  "Model: IndicConformer 120M hybrid CTC/RNN-T large, CTC head only, trained and released by AI4Bharat (IIT Madras).",
  `  Original checkpoint: https://huggingface.co/ai4bharat/indicconformer_stt_${lang}_hybrid_ctc_rnnt_large (model card licence: MIT; the repository`,
  "    has no LICENSE file; access is gated: a person accepts its conditions on Hugging Face, approval is automatic). This pack was NOT made from it directly.",
  "  ONNX export: 'IndicConformer 120M - Per-Language ONNX Models for Indian Language ASR' by Hugging Face user sulabhkatiyar,",
  "    https://huggingface.co/sulabhkatiyar/indicconformer-120m-onnx, revision 16f1697d0631c9bb88e371fca24577efe0aa8617, licensed CC BY 4.0",
  "    (https://creativecommons.org/licenses/by/4.0/). Not gated. The vocabulary (vocab.json) is from the same export, unchanged.",
  `  This file: onnxruntime.quantization.quantize_dynamic(weight_type=QInt8, op_types_to_quantize=["MatMul"], per_channel=True) of ${lang}/model.onnx; SHA-256 ${modelSha} (${provenance}).`,
  "  Changes made for Tarazu: the model was modified (dynamic INT8 quantisation of the MatMul weights only); the vocabulary was not changed.",
  "  No warranty: the export is provided as-is; CC BY 4.0 disclaims warranties (see the licence).",
  "  OPEN: the upstream model cards name no training data; the terms of the speech data AI4Bharat trained on were not reviewed for this pack.",
  "  See docs/VOICE_MODEL_LICENCE_AUDIT.md in the Tarazu repository.", "",
  "---- Upstream model licence, as stated on the AI4Bharat model card ----", upstreamMit, "",
  `---- Runtime: onnxruntime-web ${ortVersion} WebAssembly (ort-wasm-simd-threaded.wasm) ----`, ortLicense.trim(), "",
].join("\n"));
const files = [];
for (const f of ["model.onnx", "vocab.json", "contract.json", "ort-wasm-simd-threaded.wasm", "NOTICE.txt"]) { const p = path.join(tmp, f); files.push({ path: f, bytes: fs.statSync(p).size, sha256: await sha(p) }); }
const manifest = {
  version: "tarazu.langpack/1", id, packVersion: version, lang,
  model: { family: "indicconformer-120m-ctc", quantization: "int8-matmul-perchan", runtime: `onnxruntime-web ${ortVersion} wasm`, sourceRevision: "16f1697d0631c9bb88e371fca24577efe0aa8617" },
  files,
  license: { name: "MIT (AI4Bharat weights) + CC-BY-4.0 (ONNX export); training data OPEN", reviewed: !!reviewer, restrictions: ["attribution required (CC-BY-4.0): keep NOTICE.txt with the pack", "training-data terms not reviewed", ...(reviewer ? [`licence reviewed by: ${reviewer.slice(0, 120)}`] : [])] },
  approvedForProduction: false,
};
fs.writeFileSync(path.join(tmp, "manifest.json"), JSON.stringify(manifest, null, 1));
fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
console.log(`${dir}\n  ${files.map((f) => `${f.path} ${f.bytes} ${f.sha256}`).join("\n  ")}\n  model: ${provenance}\n  licence reviewed: ${reviewer ? "yes, by " + reviewer : "NO (phones will refuse to install until you rebuild with --license-reviewed-by)"}`);
