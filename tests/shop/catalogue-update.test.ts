import "fake-indexeddb/auto";
import fs from "node:fs";
import crypto from "node:crypto";
import zlib from "node:zlib";
import Dexie from "dexie";
import { beforeEach, describe, expect, it } from "vitest";
import { IdbCatalogue } from "../../shared/core/shop/catalogue";
import { IdbParts, MemoryParts, planUpdate, updateCatalogue, type FetchFn } from "../../shared/core/shop/catalogue-update";

const gz = new Uint8Array(fs.readFileSync("Tarazu_ML/System_C/C3_Product_Catalogue/extracted/india_catalogue.json.gz"));
const sha = (b: Uint8Array) => crypto.createHash("sha256").update(b).digest("hex");
const manifest = (b: Uint8Array = gz) => ({ file: "india_catalogue.json.gz", gzipSha256: sha(b), bytesGz: b.length, contentSha256: sha(zlib.gunzipSync(b)), rows: 22008, schema: "tarazu.public_catalogue/1", licence: "ODbL-1.0", note: "x" });

function server(file: Uint8Array, o: { ignoreRange?: boolean; dropAfter?: number; corrupt?: boolean } = {}) {
  const log: { url: string; range?: string; bytes: number }[] = []; let served = 0;
  const f: FetchFn = async (url, init) => {
    const range = init?.headers?.Range, m = manifest(file);
    if (url.endsWith("catalogue.manifest.json")) { const body = JSON.stringify(m); log.push({ url, bytes: body.length }); return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer, json: async () => m }; }
    let part = file, status = 200;
    if (range && !o.ignoreRange) { const [a, b] = range.replace("bytes=", "").split("-").map(Number); part = file.subarray(a, b + 1); status = 206; }
    if (o.dropAfter !== undefined && served + part.length > o.dropAfter) { log.push({ url, range, bytes: 0 }); throw new TypeError("connection lost"); }
    served += part.length; let out: Uint8Array<ArrayBuffer> = new Uint8Array(part); if (o.corrupt) { out = out.slice(); out[0] ^= 1; }
    log.push({ url, range, bytes: out.length });
    return { ok: true, status, headers: { get: () => null }, arrayBuffer: async () => out.buffer.slice(out.byteOffset, out.byteOffset + out.length) as ArrayBuffer, json: async () => ({}) };
  };
  return { f, log };
}
const online = { online: true, effectiveType: "4g" };
beforeEach(async () => { await Dexie.delete("tarazu-public-catalogue"); await Dexie.delete("tarazu-catalogue-parts"); });

describe("catalogue install and update on a poor connection", () => {
  it("first install downloads once, in ranges, verifies, installs 22,008 products", async () => {
    const s = server(gz), store = new IdbCatalogue();
    const r = await updateCatalogue({ fetch: s.f, store, parts: new MemoryParts(), net: online });
    expect(r.installed).toBe(true); expect((await store.info())!.rows).toBe(22008); expect(await store.verify()).toBeTruthy();
    expect(s.log.filter((l) => l.range).reduce((a, l) => a + l.bytes, 0)).toBe(gz.length); // every byte once
  });
  it("when already current, only the small manifest is downloaded", async () => {
    const store = new IdbCatalogue(); await store.install(gz); const s = server(gz);
    const r = await updateCatalogue({ fetch: s.f, store, parts: new MemoryParts(), net: online });
    expect(r.plan).toEqual({ action: "none", reason: "up_to_date" }); expect(r.installed).toBe(false);
    expect(s.log).toHaveLength(1); expect(s.log[0].bytes).toBeLessThan(1000);
  });
  it("a dropped connection resumes from the saved bytes, even after a restart (IndexedDB parts)", async () => {
    const store = new IdbCatalogue(), parts = new IdbParts(Dexie);
    const a = server(gz, { dropAfter: 300_000 });
    const r1 = await updateCatalogue({ fetch: a.f, store, parts, net: online, chunk: 100_000 });
    expect(r1.installed).toBe(false); expect(r1.error).toMatch(/connection lost/); expect(await store.info()).toBeNull();
    const b = server(gz), r2 = await updateCatalogue({ fetch: b.f, store, parts: new IdbParts(Dexie), net: online, chunk: 100_000 });
    expect(r2.installed).toBe(true);
    const got = b.log.filter((l) => l.range).reduce((x, l) => x + l.bytes, 0);
    expect(got).toBe(gz.length - 300_000); // only the missing part was fetched again
    expect(r2.plan).toMatchObject({ action: "download", resumeFrom: 300_000 });
  });
  it("a corrupt download is rejected, the old catalogue stays, and the bad partial is discarded", async () => {
    const store = new IdbCatalogue(); await store.install(gz);
    const newer = new Uint8Array(zlib.gzipSync(Buffer.from(zlib.gunzipSync(gz).toString("utf8").replace("Kurkure", "Kurkure "), "utf8")));
    const parts = new MemoryParts(), bad = server(newer, { corrupt: true });
    const r = await updateCatalogue({ fetch: bad.f, store, parts, net: online, chunk: 1 << 20 });
    expect(r.installed).toBe(false); expect(r.error).toMatch(/hash mismatch/);
    expect((await store.info())!.contentSha256).toBe(manifest(gz).contentSha256);
    expect(await parts.load(`catalogue:${manifest(newer).gzipSha256}`)).toBeNull();
    const good = await updateCatalogue({ fetch: server(newer).f, store, parts, net: online, chunk: 1 << 20 });
    expect(good.installed).toBe(true); expect((await store.info())!.contentSha256).toBe(manifest(newer).contentSha256);
  });
  it("a server that ignores Range still works", async () => {
    const store = new IdbCatalogue(), r = await updateCatalogue({ fetch: server(gz, { ignoreRange: true }).f, store, parts: new MemoryParts(), net: online });
    expect(r.installed).toBe(true);
  });
  it("waits for a yes on a slow or data-saver connection, and never downloads while offline", async () => {
    const m = manifest(), s = server(gz), store = new IdbCatalogue();
    expect(planUpdate(null, m, { online: true, effectiveType: "2g" })).toMatchObject({ action: "wait", reason: "slow_connection_needs_yes", bytes: gz.length });
    expect(planUpdate(null, m, { online: true, saveData: true }, { allowLarge: true })).toMatchObject({ action: "download" });
    const slow = await updateCatalogue({ fetch: s.f, store, parts: new MemoryParts(), net: { online: true, saveData: true } });
    expect(slow.installed).toBe(false); expect(s.log.filter((l) => l.range)).toHaveLength(0);
    const off = server(gz), r = await updateCatalogue({ fetch: off.f, store, parts: new MemoryParts(), net: { online: false } });
    expect(r.plan).toMatchObject({ action: "wait", reason: "offline" }); expect(off.log).toHaveLength(0);
  });
  it("a hostile manifest cannot point the download somewhere else", async () => {
    const evil: FetchFn = async () => ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0), json: async () => ({ ...manifest(), file: "../../etc/passwd" }) });
    const r = await updateCatalogue({ fetch: evil, store: new IdbCatalogue(), parts: new MemoryParts(), net: online });
    expect(r.installed).toBe(false); expect(r.error).toMatch(/bad manifest/);
  });
});
