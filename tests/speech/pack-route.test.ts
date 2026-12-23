// The shop server's voice-pack route (backend/speech-packs.mjs): read-only, Range for resumable downloads, only files a manifest names.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs module of the shop server
import { serveSpeechPacks } from "../../backend/speech-packs.mjs";

let srv: http.Server, base = "", dir = "";
const pack = (name: string, files: Record<string, string>, extra: Record<string, unknown> = {}, sizes: Record<string, number> = {}) => {
  const d = path.join(dir, name); fs.mkdirSync(d, { recursive: true });
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(d, f), body);
  const [id, v] = name.split("@");
  fs.writeFileSync(path.join(d, "manifest.json"), JSON.stringify({ version: "tarazu.langpack/1", id, packVersion: v, lang: "hi", files: Object.entries(files).map(([p, b]) => ({ path: p, bytes: sizes[p] ?? Buffer.byteLength(b), sha256: "0".repeat(64) })), ...extra }));
};
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-packs-"));
  pack("good-pack@1", { "model.onnx": "0123456789abcdef", "vocab.json": "[]" });
  pack("short-pack@1", { "model.onnx": "0123" }, {}, { "model.onnx": 99 }); // a file smaller than its manifest says: not offered
  pack("bad-name@1", { "model.onnx": "x" }, { id: "other" });              // folder and manifest disagree: not offered
  fs.writeFileSync(path.join(dir, "secret.txt"), "not a pack file");
  srv = http.createServer((q, s) => { if (!serveSpeechPacks(q, s, dir)) { s.writeHead(418); s.end(); } });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r())); base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
});
afterAll(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("voice-pack route on the shop server", () => {
  it("the index offers only complete, well-named packs, each file with its download address", async () => {
    const j = await (await fetch(base + "/speech-packs/index.json")).json();
    expect(j.version).toBe("tarazu.speech-index/1");
    expect(j.packs.map((p: { id: string }) => p.id)).toEqual(["good-pack"]);
    expect(j.packs[0].files[0].url).toBe("/speech-packs/good-pack@1/model.onnx");
  });
  it("Range requests resume: 206 with Content-Range; a whole-file GET is 200", async () => {
    const r = await fetch(base + "/speech-packs/good-pack@1/model.onnx", { headers: { range: "bytes=4-9" } });
    expect(r.status).toBe(206); expect(r.headers.get("content-range")).toBe("bytes 4-9/16"); expect(await r.text()).toBe("456789");
    const w = await fetch(base + "/speech-packs/good-pack@1/model.onnx"); expect(w.status).toBe(200); expect(await w.text()).toBe("0123456789abcdef");
    expect(w.headers.get("accept-ranges")).toBe("bytes"); expect(w.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });
  it("a range past the end is 416; a malformed range is 416", async () => {
    expect((await fetch(base + "/speech-packs/good-pack@1/model.onnx", { headers: { range: "bytes=99-" } })).status).toBe(416);
    expect((await fetch(base + "/speech-packs/good-pack@1/model.onnx", { headers: { range: "lines=1-2" } })).status).toBe(416);
  });
  it("nothing outside a manifest is served: other files, path tricks and unlisted packs are 404", async () => {
    for (const u of ["/speech-packs/good-pack@1/manifest.json", "/speech-packs/good-pack@1/../secret.txt", "/speech-packs/good-pack@1/%2e%2e/secret.txt", "/speech-packs/short-pack@1/model.onnx", "/speech-packs/secret.txt", "/speech-packs/bad-name@1/model.onnx"])
      expect((await fetch(base + u)).status, u).toBe(404);
  });
  it("read-only: upload methods are refused; other paths are left to the app", async () => {
    expect((await fetch(base + "/speech-packs/good-pack@1/model.onnx", { method: "PUT", body: "x" })).status).toBe(405);
    expect((await fetch(base + "/counter")).status).toBe(418);
  });
});
