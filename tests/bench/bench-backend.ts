// Server-side scale benchmark on the real Store (SQLite file on disk, WAL, synchronous=FULL) and real cryptography.
// Node only; says nothing about phones. Run: npx tsx tests/bench/bench-backend.ts [N]
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { Store } from "../../backend/src/store";
import { DeviceCore } from "../../shared/core/ledger/device";
import { lineTotal } from "../../shared/core/ledger/money";
import { newIdentity, signEvent, verifyEvent } from "../../shared/core/sync/crypto";

const N = Number(process.argv[2] ?? 100_000), BATCH = 500;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-bench-")), file = path.join(dir, "bench.sqlite");
const s = new Store(file);
const c = s.createShop({ shopName: "Bench", ownerName: "O", deviceName: "p" });
const a = s.auth(c.token), id = newIdentity(); s.registerKey(a, id.pub);
const core = new DeviceCore({ deviceId: c.deviceId, deviceName: c.deviceName, actorId: c.memberId, actorName: c.memberName, role: "owner" }, () => Date.now());
const P = 200;
for (let i = 0; i < P; i++) core.create({ k: "PRODUCT_SAVED", productId: "prod" + String(i).padStart(5, "0"), name: "Item " + i, aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000 + i, rateBase: 1, lowStockBase: 5, isNew: true, openingBase: 10_000_000, costPaise: 800 });
const t = (f: () => void) => { const t0 = performance.now(); f(); return performance.now() - t0; };
for (let i = 0; i < N; i++) { const p = i % P, q = 1 + (i % 5), r = 1000 + p, l = lineTotal(q, r, 1); core.create({ k: "SALE", lines: [{ productId: "prod" + String(p).padStart(5, "0"), qtyBase: q, ratePaise: r, rateBase: 1, linePaise: l }], totalPaise: l, paidPaise: l }); }
const evs = [...core.events.values()].sort((x, y) => x.seq - y.seq);

const signMs = t(() => { for (const e of evs.slice(0, 2000)) signEvent(e, id.seed); }) / 2000;
const signed = evs.slice(0, 2000).map((e) => signEvent(e, id.seed));
const verifyMs = t(() => { for (const e of signed) verifyEvent(e, id.pub); }) / 2000;

const batchMs: number[] = []; let accepted = 0;
const total = t(() => { for (let i = 0; i < evs.length; i += BATCH) { const b = t(() => { accepted += s.push(a, evs.slice(i, i + BATCH)).acks.filter((k) => k.status === "accepted").length; }); batchMs.push(b); } });
const sorted = [...batchMs].sort((x, y) => x - y);
let pulled = 0; const pullMs = t(() => { let cur = 0; for (let more = true; more;) { const p = s.pull(a, cur, 500); pulled += p.events.length; cur = p.nextCursor; more = p.hasMore; } });
const reportMs = t(() => { s.report(a); });
const conflictsMs = t(() => { s.conflicts(a); });
const dupMs = t(() => { s.push(a, evs.slice(0, BATCH)); });
console.log(JSON.stringify({
  events: evs.length, accepted, pushTotalSec: +(total / 1000).toFixed(1), pushEventsPerSec: Math.round(evs.length / (total / 1000)), batch500P50ms: +sorted[Math.floor(sorted.length / 2)].toFixed(1), batch500MaxMs: +sorted[sorted.length - 1].toFixed(1),
  pullAllEvents: pulled, pullAllMs: Math.round(pullMs), reportFull100kMs: Math.round(reportMs), conflictsFull100kMs: Math.round(conflictsMs), duplicateBatch500Ms: +dupMs.toFixed(1),
  signMsPerEvent: +signMs.toFixed(3), verifyMsPerEvent: +verifyMs.toFixed(3), dbMB: +(fs.statSync(file).size / 1048576).toFixed(1), heapMB: Math.round(process.memoryUsage().heapUsed / 1048576), node: process.version,
}));
s.close(); fs.rmSync(dir, { recursive: true, force: true });
