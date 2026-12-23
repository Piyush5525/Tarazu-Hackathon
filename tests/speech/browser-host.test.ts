// The phone's speech worker host (shared/ai/speech/browser/host.ts) with in-memory storage, an in-memory "shop server" answering HTTP Range
// requests, and a SCRIPTED stand-in for ONNX Runtime (it returns fixed logits; it is NOT speech recognition and measures nothing about ASR).
// Real ONNX Runtime Web on the real IndicConformer packs is tests/speech/real/ort-web.real.test.ts.
import { describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { LANGPACK_VERSION, SpeechError } from "@/ai/speech/contract";
import { MemoryPackStorage, parseManifest, type Manifest } from "@/ai/speech/packs";
import { prepareClip } from "@/ai/speech/audio";
import { SpeechHost, INDEX_PATH } from "@/ai/speech/browser/host";
import { httpRangeFetcher } from "@/ai/speech/browser/fetcher";
import type { OrtEnvModule } from "@/ai/speech/browser/ort-provider";
import { bytesOf, tone } from "./mock-provider";

const VOCAB = ["▁ramesh", "▁ne", "▁500", "▁diye"], BLANK = VOCAB.length, V = BLANK + 1;
const enc = (s: string) => new TextEncoder().encode(s);
function packFiles(o: { ortWeb?: string; frontend?: string } = {}) {
  return {
    "model.onnx": bytesOf(300_000, 7), "vocab.json": enc(JSON.stringify(VOCAB)), "ort-wasm-simd-threaded.wasm": bytesOf(5000, 9), "NOTICE.txt": enc("test pack, not a model"),
    "contract.json": enc(JSON.stringify({ schema: "tarazu.ctc-contract/1", model: "model.onnx", vocab: "vocab.json", sampleRate: 16000, frontend: { type: o.frontend ?? "indicconformer_logmel_v1" }, input: "audio_signal", lengthInput: "length", output: "logprobs", blank: BLANK, runtime: { ortWeb: o.ortWeb ?? "1.31.1" } })),
  } as Record<string, Uint8Array>;
}
function manifestOf(lang: "hi" | "bn", files: Record<string, Uint8Array>, o: { reviewed?: boolean; version?: string } = {}): Manifest {
  const id = `indicconformer-${lang}-int8`, v = o.version ?? "1";
  return parseManifest({ version: LANGPACK_VERSION, id, packVersion: v, lang, model: { family: "test", quantization: "none", runtime: "test" }, approvedForProduction: false,
    files: Object.entries(files).map(([path, b]) => ({ path, bytes: b.length, sha256: bytesToHex(sha256(b)), url: `/speech-packs/${id}@${v}/${path}` })), license: { name: "test", reviewed: o.reviewed ?? true, restrictions: [] } });
}
/** an in-memory shop server: index + ranged files, with switches to go offline, drop a connection or corrupt a byte */
function server(packs: { m: Manifest; files: Record<string, Uint8Array> }[]) {
  const s = { offline: false, dropAfter: Infinity as number, corrupt: "" as string, requests: [] as string[], served: 0 };
  const fetchFn = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input)); s.requests.push(url.pathname + " " + (new Headers(init?.headers).get("range") ?? ""));
    if (s.offline) throw new TypeError("Failed to fetch");
    if (url.pathname === INDEX_PATH) return new Response(JSON.stringify({ version: "tarazu.speech-index/1", packs: packs.map((p) => p.m) }), { status: 200 });
    for (const p of packs) for (const f of p.m.files) if (f.url === url.pathname) {
      const m = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get("range") ?? ""), a = m ? +m[1] : 0, b = m ? +m[2] + 1 : f.bytes;
      let body = p.files[f.path].slice(a, b); if (s.corrupt === f.path) { body = body.slice(); body[0] ^= 0xff; }
      if (s.served + body.length > s.dropAfter) throw new TypeError("network changed");
      s.served += body.length; return new Response(body, { status: m ? 206 : 200 });
    }
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { s, fetchFn };
}
/** scripted ONNX Runtime: checks it got the pack's own bytes, returns logits spelling "ramesh ne 500 diye" */
function fakeOrt(model: Uint8Array, calls = { create: 0, run: 0, release: 0 }) {
  class Tensor { constructor(public type: string, public data: Float32Array | BigInt64Array, public dims: readonly number[]) {} }
  const ort = {
    env: { wasm: {} as Record<string, unknown>, versions: { web: "1.31.1" } }, Tensor,
    InferenceSession: { create: async (b: Uint8Array) => {
      calls.create++; if (b.length !== model.length || b[0] !== model[0] || b[b.length - 1] !== model[model.length - 1]) throw new Error("not the pack's model");
      return { inputNames: ["audio_signal", "length"], outputNames: ["logprobs"], release: async () => { calls.release++; },
        run: async (feeds: Record<string, Tensor>) => {
          calls.run++; const T = Math.ceil(feeds.audio_signal.dims[2] / 4), ids = [0, BLANK, 1, BLANK, 2, 2, BLANK, 3], lg = new Float32Array(T * V).fill(-20);
          for (let t = 0; t < T; t++) lg[t * V + (t < ids.length ? ids[t] : BLANK)] = 0;
          return { logprobs: new Tensor("float32", lg, [1, T, V]) };
        } };
    } },
  };
  return { ort: ort as unknown as OrtEnvModule, calls };
}
function rig(o: { reviewed?: boolean; capacity?: number; ortWeb?: string; frontend?: string } = {}) {
  const files = packFiles(o), m = manifestOf("hi", files, o), srv = server([{ m, files }]), storage = new MemoryPackStorage(o.capacity), fo = fakeOrt(files["model.onnx"]);
  const host = new SpeechHost({ storage, ort: fo.ort, fetch: srv.fetchFn, reserveBytes: 0, chunkBytes: 64 * 1024 });
  return { host, storage, srv, m, files, fo };
}
const clip = () => prepareClip({ samples: tone(1500), sampleRate: 16000, channels: 1 });
const BASE = "http://shop.local:3443";

describe("voice packs on the phone: list, install, resume, verify, delete", () => {
  it("lists what the shop server offers with its size; nothing is downloaded until Install", async () => {
    const r = rig(), l = await r.host.list(BASE);
    expect(l.serverReachable).toBe(true); expect(l.packs).toHaveLength(1);
    expect(l.packs[0]).toMatchObject({ lang: "hi", status: "not_installed", totalBytes: Object.values(r.files).reduce((n, b) => n + b.length, 0), approvedForProduction: false, onServer: true });
    expect(r.srv.s.requests.filter((x) => !x.startsWith(INDEX_PATH))).toEqual([]);
  });
  it("installs with progress, verifies every file, and the pack then works with the network off", async () => {
    const r = rig(); await r.host.list(BASE); const seen: string[] = [];
    await r.host.install(r.m.id, r.m.packVersion, (p) => seen.push(p.phase));
    expect(seen).toContain("download"); expect(seen).toContain("verify");
    expect(r.srv.s.requests.every((x) => x.startsWith(INDEX_PATH) || /bytes=\d+-\d+$/.test(x))).toBe(true);
    r.srv.s.offline = true;
    const l = await r.host.list(BASE); expect(l.serverReachable).toBe(false); expect(l.packs[0].status).toBe("installed");
    expect((await r.host.availability("hi")).usable).toBe(true);
    const t = await r.host.transcribe(clip(), "hi");
    expect(t.text).toBe("ramesh ne 500 diye"); expect(t.runtime.kind).toBe("browser_wasm"); expect(t.experimental).toBe(true);
  });
  it("refuses a pack whose licence was not reviewed by a person, and says so", async () => {
    const r = rig({ reviewed: false }); await r.host.list(BASE);
    await expect(r.host.install(r.m.id, r.m.packVersion, () => {})).rejects.toMatchObject({ code: "license_not_reviewed" });
    expect(r.srv.s.served).toBe(0);
  });
  it("an interrupted download is kept and resumes from where it stopped, not from zero", async () => {
    const r = rig(); await r.host.list(BASE); r.srv.s.dropAfter = 150_000;
    await expect(r.host.install(r.m.id, r.m.packVersion, () => {})).rejects.toMatchObject({ code: "network_unavailable" });
    const mid = (await r.host.list(BASE)).packs[0]; expect(mid.status).toBe("partial"); expect(mid.downloadedBytes).toBeGreaterThan(100_000);
    r.srv.s.dropAfter = Infinity; const before = r.srv.s.served;
    await r.host.install(r.m.id, r.m.packVersion, () => {});
    expect(r.srv.s.served - before).toBeLessThan(mid.totalBytes - 100_000);
    expect((await r.host.list(BASE)).packs[0].status).toBe("installed");
  });
  it("a file that fails its SHA-256 is thrown away and the pack is not installed", async () => {
    const r = rig(); await r.host.list(BASE); r.srv.s.corrupt = "model.onnx";
    await expect(r.host.install(r.m.id, r.m.packVersion, () => {})).rejects.toMatchObject({ code: "model_corrupt" });
    expect((await r.host.list(BASE)).packs[0].status).not.toBe("installed");
    await expect(r.host.transcribe(clip(), "hi")).rejects.toBeInstanceOf(SpeechError);
  });
  it("not enough space: refused before downloading, with the sizes", async () => {
    const r = rig({ capacity: 200_000 }); const l = await r.host.list(BASE);
    expect(l.packs[0].enoughSpace).toBe(false);
    await expect(r.host.install(r.m.id, r.m.packVersion, () => {})).rejects.toMatchObject({ code: "storage_full" });
  });
  it("a damaged installed file is detected by Check files and by loading; the model is never opened", async () => {
    const r = rig(); await r.host.list(BASE); await r.host.install(r.m.id, r.m.packVersion, () => {});
    const k = [...r.storage.files.keys()].find((x) => x.endsWith("/model.onnx"))!; const b = r.storage.files.get(k)!; b[100] ^= 1;
    expect(await r.host.verify(r.m.id, r.m.packVersion)).toBe("corrupt");
    await expect(r.host.load("hi")).rejects.toMatchObject({ code: "model_corrupt" });
    expect(r.fo.calls.create).toBe(0);
  });
  it.each(["ort-wasm-simd-threaded.wasm", "vocab.json", "contract.json"])("a damaged %s (same size) is refused at load; the model is never opened", async (file) => {
    const r = rig(); await r.host.list(BASE); await r.host.install(r.m.id, r.m.packVersion, () => {});
    const k = [...r.storage.files.keys()].find((x) => x.endsWith("/" + file))!; const b = r.storage.files.get(k)!; b[b.length - 2] ^= 1;
    await expect(r.host.load("hi")).rejects.toMatchObject({ code: "model_corrupt" });
    expect(r.fo.calls.create).toBe(0);
  });
  it("loading reads each pack file once (its hash is checked on those same bytes), not a second time for a separate check", async () => {
    const r = rig(); await r.host.list(BASE); await r.host.install(r.m.id, r.m.packVersion, () => {});
    const reads: Record<string, number> = {}, orig = r.storage.read.bind(r.storage);
    r.storage.read = async (p: string, s: number, e: number) => { const f = p.split("/").pop()!; reads[f] = (reads[f] ?? 0) + (e - s); return orig(p, s, e); };
    await r.host.load("hi");
    const size = (f: string) => r.m.files.find((x) => x.path === f)!.bytes;
    for (const f of ["model.onnx", "ort-wasm-simd-threaded.wasm", "vocab.json", "contract.json"]) expect(reads[f], f).toBe(size(f));
    expect(r.fo.calls.create).toBe(1);
  });
  it("delete removes the files and frees the model; the language is then unavailable and typing still works", async () => {
    const r = rig(); await r.host.list(BASE); await r.host.install(r.m.id, r.m.packVersion, () => {}); await r.host.load("hi");
    await r.host.remove(r.m.id, r.m.packVersion);
    expect([...r.storage.files.keys()].some((x) => x.startsWith("packs/"))).toBe(false);
    expect(r.fo.calls.release).toBeGreaterThan(0);
    expect((await r.host.availability("hi")).usable).toBe(false);
  });
  it("only one model is loaded; switching language unloads the other", async () => {
    const hiF = packFiles(), bnF = packFiles(), hi = manifestOf("hi", hiF), bn = manifestOf("bn", bnF), srv = server([{ m: hi, files: hiF }, { m: bn, files: bnF }]);
    const fo = fakeOrt(hiF["model.onnx"]), host = new SpeechHost({ storage: new MemoryPackStorage(), ort: fo.ort, fetch: srv.fetchFn, reserveBytes: 0 });
    await host.list(BASE); await host.install(hi.id, "1", () => {}); await host.install(bn.id, "1", () => {});
    await host.load("hi"); await host.load("bn");
    expect(fo.calls.create).toBe(2); expect(fo.calls.release).toBe(1);
  });
  it("audio is wiped after transcription", async () => {
    const r = rig(); await r.host.list(BASE); await r.host.install(r.m.id, r.m.packVersion, () => {});
    const c = clip(); await r.host.transcribe(c, "hi"); expect(c.samples.every((x) => x === 0)).toBe(true);
  });
  it("a pack built for another ONNX Runtime Web version, or an unsupported front end, is refused at load", async () => {
    for (const o of [{ ortWeb: "1.20.0" }, { frontend: "nemo_logmel" }]) {
      const r = rig(o); await r.host.list(BASE); await r.host.install(r.m.id, r.m.packVersion, () => {});
      await expect(r.host.load("hi")).rejects.toMatchObject({ code: "model_corrupt" });
    }
  });
  it("low memory reported by the phone stops the load with a clear code", async () => {
    const files = packFiles(), m = manifestOf("hi", files), srv = server([{ m, files }]);
    const host = new SpeechHost({ storage: new MemoryPackStorage(), ort: fakeOrt(files["model.onnx"]).ort, fetch: srv.fetchFn, reserveBytes: 0, memory: async () => 1000 });
    await host.list(BASE); await host.install(m.id, "1", () => {});
    await expect(host.load("hi")).rejects.toMatchObject({ code: "low_memory" });
  });
  it("offline with nothing installed: an empty list, not an error", async () => {
    const r = rig(); r.srv.s.offline = true; const l = await r.host.list(BASE);
    expect(l).toEqual({ packs: [], serverReachable: false });
  });
});

describe("pack downloader", () => {
  const file = { url: "/speech-packs/x@1/model.onnx", path: "model.onnx", bytes: 10 };
  it("only downloads from the app's own origin", async () => {
    const f = httpRangeFetcher({ base: BASE, fetch: (async () => new Response(new Uint8Array(10), { status: 206 })) as unknown as typeof fetch });
    await expect(f({ ...file, url: "https://elsewhere.example/model.onnx" }, { start: 0, end: 10 })).rejects.toMatchObject({ code: "manifest_invalid" });
    expect((await f(file, { start: 0, end: 10 })).length).toBe(10);
  });
  it("a short answer or a non-range answer is an interrupted download, never accepted", async () => {
    const short = httpRangeFetcher({ base: BASE, fetch: (async () => new Response(new Uint8Array(4), { status: 206 })) as unknown as typeof fetch });
    await expect(short(file, { start: 0, end: 10 })).rejects.toMatchObject({ code: "download_interrupted" });
    const full = httpRangeFetcher({ base: BASE, fetch: (async () => new Response(new Uint8Array(10), { status: 200 })) as unknown as typeof fetch });
    await expect(full(file, { start: 2, end: 6 })).rejects.toMatchObject({ code: "download_interrupted" });
  });
});
