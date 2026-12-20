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
const a = s.auth(c.token), id = newIdentity();   // no key registered here: this is the unsigned legacy path, comparable with the Phase 1 numbers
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
const reportMs = t(() => { s.report(a); });                       // cold: parses and projects all events once
const reportWarmMs = t(() => { s.report(a); });                   // same cursor: served from memory
const conflictsMs = t(() => { s.conflicts(a); });
const summaryColdMs = t(() => { s.summary(a); });                  // builds the day table from the log once (also what a restored backup pays once)
const summaryWarmMs = t(() => { s.summary(a); });
const oneMore = core.create({ k: "SALE", lines: [{ productId: "prod00001", qtyBase: 1, ratePaise: 1001, rateBase: 1, linePaise: 1001 }], totalPaise: 1001, paidPaise: 1001 });
s.push(a, [oneMore]);
const summaryAfterOneMs = t(() => { s.summary(a); });              // incremental: replays ONE entry
const reportAfterOneMs = t(() => { s.report(a); });                // full projection again (honest: still O(events) after a change)
const sum = s.summary(a), full = s.report(a);
const verified = sum.totals.salesPaise === full.sales.totalPaise && sum.totals.cashPaise === full.sales.cashPaise && sum.totals.bills === full.sales.count;
const dupMs = t(() => { s.push(a, evs.slice(0, BATCH)); });
// signed push (the production path once a phone registers its key): every entry is verified
const c2 = s.createShop({ shopName: "Signed", ownerName: "O", deviceName: "p" }), a2 = s.auth(c2.token), id2 = newIdentity(); s.registerKey(a2, id2.pub);
const core2 = new DeviceCore({ deviceId: c2.deviceId, deviceName: c2.deviceName, actorId: c2.memberId, actorName: c2.memberName, role: "owner" }, () => Date.now());
core2.create({ k: "PRODUCT_SAVED", productId: "prod00001", name: "Item", aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 5, isNew: true, openingBase: 10_000_000 });
for (let i = 0; i < 5000; i++) core2.create({ k: "SALE", lines: [{ productId: "prod00001", qtyBase: 1, ratePaise: 1000, rateBase: 1, linePaise: 1000 }], totalPaise: 1000, paidPaise: 1000 });
const sev = [...core2.events.values()].sort((x, y) => x.seq - y.seq).map((e) => signEvent(e, id2.seed));
let sacc = 0; const signedMs = t(() => { for (let i = 0; i < sev.length; i += BATCH) sacc += s.push(a2, sev.slice(i, i + BATCH)).acks.filter((k) => k.status === "accepted").length; });
console.log(JSON.stringify({ signedPush5000: { accepted: sacc, ms: Math.round(signedMs), eventsPerSec: Math.round(sev.length / (signedMs / 1000)) } }));
console.log(JSON.stringify({
  events: evs.length, accepted, pushTotalSec: +(total / 1000).toFixed(1), pushEventsPerSec: Math.round(evs.length / (total / 1000)), batch500P50ms: +sorted[Math.floor(sorted.length / 2)].toFixed(1), batch500MaxMs: +sorted[sorted.length - 1].toFixed(1),
  pullAllEvents: pulled, pullAllMs: Math.round(pullMs), reportFull100kMs: Math.round(reportMs), reportWarmMs: +reportWarmMs.toFixed(2), reportAfterOneNewEventMs: Math.round(reportAfterOneMs), summaryColdMs: Math.round(summaryColdMs), summaryWarmMs: +summaryWarmMs.toFixed(2), summaryAfterOneNewEventMs: +summaryAfterOneMs.toFixed(2), summaryEqualsFullRebuild: verified, conflictsFull100kMs: Math.round(conflictsMs), duplicateBatch500Ms: +dupMs.toFixed(1),
  signMsPerEvent: +signMs.toFixed(3), verifyMsPerEvent: +verifyMs.toFixed(3), dbMB: +(fs.statSync(file).size / 1048576).toFixed(1), heapMB: Math.round(process.memoryUsage().heapUsed / 1048576), node: process.version,
}));
s.close(); fs.rmSync(dir, { recursive: true, force: true });
