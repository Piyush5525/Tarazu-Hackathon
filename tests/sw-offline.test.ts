// The service worker's large-asset logic (decoder + catalogue) run against a fake Cache Storage and a fake network.
import crypto from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const src = fs.readFileSync("frontend/scripts/sw-assets.src.js", "utf8");
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: string | Request) => (typeof r === "string" ? r : new URL(r.url, "http://x").pathname);
  return { stores, async open(n: string) { const m = stores.get(n) ?? stores.set(n, new Map()).get(n)!; return { async match(r: string | Request) { return m.get(key(r))?.clone(); }, async put(r: string, res: Response) { m.set(key(r), res); }, async delete(r: string) { return m.delete(key(r)); } }; }, async keys() { return [...stores.keys()]; } };
}
function world(files: Record<string, Buffer>, net: { up: boolean; truncate?: string; corrupt?: string }) {
  const log: string[] = [];
  const fetchFn = async (u: string | Request) => {
    const url = typeof u === "string" ? u : new URL(u.url).pathname; log.push(url);
    if (!net.up) throw new TypeError("offline");
    let b = files[url]; if (!b) return new Response("no", { status: 404 });
    if (net.truncate === url) { const half = b.subarray(0, b.length >> 1); return new Response(new ReadableStream({ start(c) { c.enqueue(half); c.error(new TypeError("connection reset")); } })); }
    if (net.corrupt === url) { b = Buffer.from(b); b[3] ^= 0xff; }
    return new Response(new Uint8Array(b));
  };
  const caches = fakeCaches();
  const ctx = vm.createContext({ Response, Uint8Array, Array, Object, JSON, Set, String, Error }); vm.runInContext(src + "\nthis.syncAssets = syncAssets; this.serveAsset = serveAsset;", ctx);
  const deps = { caches, fetch: fetchFn, subtle: crypto.webcrypto.subtle };
  return { log, caches, deps, sync: (a: unknown[]) => (ctx as unknown as { syncAssets: (d: unknown, a: unknown[]) => Promise<{ url: string; action: string; error?: string }[]> }).syncAssets(deps, a), serve: (u: string) => (ctx as unknown as { serveAsset: (d: unknown, r: unknown, u: URL) => Promise<Response> }).serveAsset(deps, new Request("http://x" + u), new URL("http://x" + u)) };
}
const wasmV1 = Buffer.from("wasm-v1-".repeat(4000)), catV1 = Buffer.from("catalogue-v1-".repeat(5000)), catV2 = Buffer.from("catalogue-v2-".repeat(5000));
const asset = (url: string, b: Buffer, type = "application/octet-stream") => ({ url, type, bytes: b.length, sha256: sha(b) });

describe("service worker large assets", () => {
  it("installs online, then serves both assets with the network completely down", async () => {
    const w = world({ "/vendor/zxing_reader.wasm": wasmV1, "/data/india_catalogue.json.gz": catV1 }, { up: true });
    const A = [asset("/vendor/zxing_reader.wasm", wasmV1), asset("/data/india_catalogue.json.gz", catV1)];
    expect((await w.sync(A)).map((r) => r.action)).toEqual(["downloaded", "downloaded"]);
    const offline = world({}, { up: false }); offline.caches.stores.set("tarazu-assets-v1", w.caches.stores.get("tarazu-assets-v1")!);
    expect(Buffer.from(await (await offline.serve("/vendor/zxing_reader.wasm")).arrayBuffer()).equals(wasmV1)).toBe(true);
    expect(Buffer.from(await (await offline.serve("/data/india_catalogue.json.gz")).arrayBuffer()).equals(catV1)).toBe(true);
    expect(offline.log).toEqual([]); // nothing went to the network
  });
  it("a new app build with unchanged assets downloads nothing", async () => {
    const files = { "/vendor/zxing_reader.wasm": wasmV1, "/data/india_catalogue.json.gz": catV1 }, A = [asset("/vendor/zxing_reader.wasm", wasmV1), asset("/data/india_catalogue.json.gz", catV1)];
    const w = world(files, { up: true }); await w.sync(A); w.log.length = 0;
    expect((await w.sync(A)).map((r) => r.action)).toEqual(["kept", "kept"]); expect(w.log).toEqual([]);
  });
  it("only the changed asset is fetched on an update", async () => {
    const w = world({ "/vendor/zxing_reader.wasm": wasmV1, "/data/india_catalogue.json.gz": catV1 }, { up: true });
    await w.sync([asset("/vendor/zxing_reader.wasm", wasmV1), asset("/data/india_catalogue.json.gz", catV1)]); w.log.length = 0;
    const w2 = { ...w, deps: { ...w.deps } }; void w2;
    const up = world({ "/vendor/zxing_reader.wasm": wasmV1, "/data/india_catalogue.json.gz": catV2 }, { up: true }); up.caches.stores.set("tarazu-assets-v1", w.caches.stores.get("tarazu-assets-v1")!);
    expect((await up.sync([asset("/vendor/zxing_reader.wasm", wasmV1), asset("/data/india_catalogue.json.gz", catV2)])).map((r) => r.action)).toEqual(["kept", "downloaded"]);
    expect(up.log).toEqual(["/data/india_catalogue.json.gz"]);
  });
  it("an interrupted or corrupt update keeps the old, working copy", async () => {
    const A1 = [asset("/data/india_catalogue.json.gz", catV1)], A2 = [asset("/data/india_catalogue.json.gz", catV2)];
    const first = world({ "/data/india_catalogue.json.gz": catV1 }, { up: true }); await first.sync(A1); const store = first.caches.stores.get("tarazu-assets-v1")!;
    for (const net of [{ up: true, truncate: "/data/india_catalogue.json.gz" }, { up: true, corrupt: "/data/india_catalogue.json.gz" }, { up: false }]) {
      const w = world({ "/data/india_catalogue.json.gz": catV2 }, net); w.caches.stores.set("tarazu-assets-v1", store);
      const [r] = await w.sync(A2); expect(r.action).toBe("failed");
      expect(Buffer.from(await (await w.serve("/data/india_catalogue.json.gz")).arrayBuffer()).equals(catV1)).toBe(true);
    }
    const ok = world({ "/data/india_catalogue.json.gz": catV2 }, { up: true }); ok.caches.stores.set("tarazu-assets-v1", store); // later, with a good connection, it completes
    expect((await ok.sync(A2))[0].action).toBe("downloaded");
    expect(Buffer.from(await (await ok.serve("/data/india_catalogue.json.gz")).arrayBuffer()).equals(catV2)).toBe(true);
  });
  it("a wrong size or a 404 is refused", async () => {
    const w = world({ "/vendor/zxing_reader.wasm": wasmV1 }, { up: true });
    const r = await w.sync([{ ...asset("/vendor/zxing_reader.wasm", wasmV1), bytes: 5 }, asset("/data/missing.gz", catV1)]);
    expect(r.map((x) => x.action)).toEqual(["failed", "failed"]);
  });
  it("assets that a new build no longer lists are removed", async () => {
    const w = world({ "/vendor/zxing_reader.wasm": wasmV1 }, { up: true }); await w.sync([asset("/vendor/zxing_reader.wasm", wasmV1)]);
    await w.sync([]); expect([...w.caches.stores.get("tarazu-assets-v1")!.keys()].filter((k) => k.startsWith("/vendor"))).toEqual([]);
  });
  it("the generated sw.js keeps assets out of the per-build shell cache and out of the activate clean-up", () => {
    const g = fs.readFileSync("frontend/scripts/gen-sw.mjs", "utf8");
    expect(g).toContain("(ocr|vendor|data)"); expect(g).toContain('k.startsWith("tarazu-shell-")'); expect(src).toContain('"tarazu-assets-v1"');
  });
});
