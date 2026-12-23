// Large offline assets (barcode decoder, product catalogue): kept in their own cache that survives app updates, keyed by content hash.
// A new app build does NOT download them again unless their hash changed, and a partial or corrupt download never replaces a good copy.
// Pure function of its dependencies so tests/sw-offline.test.ts can run it in Node. Inlined into sw.js by gen-sw.mjs.
const ASSET_CACHE = "tarazu-assets-v1", ASSET_RECORD = "/__assets__/installed";
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
async function syncAssets(deps, assets) {
  const cache = await deps.caches.open(ASSET_CACHE), report = [];
  const rec = await cache.match(ASSET_RECORD);
  let installed = {}; try { installed = rec ? await rec.json() : {}; } catch { installed = {}; }
  for (const a of assets) {
    if (installed[a.url] === a.sha256 && (await cache.match(a.url))) { report.push({ url: a.url, action: "kept" }); continue; }
    try {
      const r = await deps.fetch(a.url, { cache: "no-store" });
      if (!r.ok) throw new Error("http " + r.status);
      const buf = await r.arrayBuffer(); // read to the end first: a dropped connection throws here, before anything is stored
      if (buf.byteLength !== a.bytes) throw new Error("size " + buf.byteLength + " != " + a.bytes);
      const h = toHex(await deps.subtle.digest("SHA-256", buf));
      if (h !== a.sha256) throw new Error("hash mismatch");
      await cache.put(a.url, new Response(buf, { headers: { "content-type": a.type } }));
      installed[a.url] = a.sha256;
      await cache.put(ASSET_RECORD, new Response(JSON.stringify(installed)));
      report.push({ url: a.url, action: "downloaded", bytes: a.bytes });
    } catch (e) { report.push({ url: a.url, action: "failed", error: String(e && e.message || e) }); }
  }
  const listed = new Set(assets.map((a) => a.url));
  for (const u of Object.keys(installed)) if (!listed.has(u)) { await cache.delete(u); delete installed[u]; await cache.put(ASSET_RECORD, new Response(JSON.stringify(installed))); }
  return report;
}
async function serveAsset(deps, req, url) {
  const cache = await deps.caches.open(ASSET_CACHE);
  return (await cache.match(url.pathname)) || deps.fetch(req);
}
