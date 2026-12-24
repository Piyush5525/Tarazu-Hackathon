// How much does the relay have to do? Fictional shops, simulated hours, the REAL relay code (signature checks included) on a real SQLite file
// on this computer. It never touches the internet: the public relay must not be load-tested.
//   npm run bench:relay                         per-shop table: phones x sales a day, one 12-hour day
//   npm run bench:relay -- scale 1000 3 200 10  1000 shops, 3 phones, 200 sales a day, the first 10 simulated minutes of the busiest hour (a 5th number: quiet minutes after it, normally 15)
//   npm run bench:relay -- outage 20           20 shops, and the relay is down from minute 30 to 60
// Measured: requests, letters, queue, repeats, failures, database file, handler time, processor time, memory. Rows read and written are the
// number of each request x the rows Cloudflare's own runtime reported for it (cloud/relay/tests/smoke.ts), because SQLite does not report them.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import crypto from "node:crypto"; import { DatabaseSync } from "node:sqlite";
import worker from "../../cloud/relay/src/index";
import type { Env } from "../../cloud/relay/src/env";
import { digestText, HEAD, requestText, roomText } from "../../shared/core/sync/relay-api";
import { d1 } from "../remote/world";

// the app's own schedule (shared/core/ledger/client.ts)
const LOOK = [20_000, 30_000, 60_000, 120_000, 300_000], HELPER_WAIT = 3_000, OWNER_WAIT = 10_000, BACKUP_EVERY = 600_000;
/** rows [read, written] per request on Cloudflare's runtime, 24 Dec 2026. mail: per letter in the request */
const ROWS: Record<string, [number, number]> = { "GET /v1/mail": [3, 0], "POST /v1/mail": [3.6, 5], "POST /v1/mail/confirm": [2, 1], "POST /v1/backup/part": [3, 1], "POST /v1/backup/commit": [6.5, 3] };
const hex = (b: Uint8Array | Buffer) => Buffer.from(b).toString("hex"), sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
type Dev = { key: crypto.KeyObject; pub: string; room: string; owner: boolean; shop: number; due: number; quiet: number; outbox: number; known: number; id: number };
type Shop = { devs: Dev[]; pending: { at: number; dev: number }[]; backupAt: number; changed: boolean; version: number; holder: string };

async function run(o: { shops: number; phones: number; sales: number; minutes: number; hours: number; lose: number; outage?: [number, number]; backup: boolean; tail?: number }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-load-")), db = new DatabaseSync(path.join(dir, "relay.db")), vault = new DatabaseSync(path.join(dir, "vault.db"));
  for (const x of [db, vault]) x.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=OFF");
  for (const f of fs.readdirSync("cloud/relay/migrations").sort()) db.exec(fs.readFileSync("cloud/relay/migrations/" + f, "utf8")); for (const f of fs.readdirSync("cloud/relay/migrations-backup")) vault.exec(fs.readFileSync("cloud/relay/migrations-backup/" + f, "utf8"));
  const free = { limit: async () => ({ success: true }) }; let down = false; const real = d1(db);
  const env: Env = { DB: { prepare: (s) => { if (down) throw new Error("outage"); return real.prepare(s); }, batch: (l) => { if (down) throw new Error("outage"); return real.batch(l); } }, VAULT: d1(vault), RL_OPEN: free, RL_PHONE: free, MAX_ROOMS: "1000000", MAX_VAULTS: "1000000" };
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const T0 = Date.UTC(2026, 11, 24, 4, 0, 0); let vt = T0; const clock = Date.now; Date.now = () => vt; const quietErr = console.error; console.error = () => {};
  const count: Record<string, number> = {}, ms: number[] = []; let letters = 0, already = 0, failed = 0, maxQueue = 0, looks = 0, drained = 0, bytes = 0, delivered = 0, made = 0, rss = 0;
  const call = async (d: Dev, method: string, p: string, body?: unknown, holder?: string) => {
    const text = body === undefined ? "" : JSON.stringify(body), t = vt, dig = crypto.createHash("sha256").update(digestText("relay", requestText(method, p, d.room, t, sha(text), holder))).digest(), key = `${method} ${p.split("?")[0]}`;
    count[key] = (count[key] ?? 0) + 1; bytes += text.length + 700;
    const s = performance.now(), r = await worker.fetch(new Request("https://load.test" + p, { method, ...(text ? { body: text } : {}), headers: { [HEAD.key]: d.pub, [HEAD.room]: d.room, [HEAD.time]: String(t), [HEAD.sig]: hex(crypto.sign(null, dig, d.key)), ...(holder ? { [HEAD.holder]: holder } : {}) } }), env); ms.push(performance.now() - s);
    const j = await r.json() as Record<string, never>; if (!r.ok && !down) throw new Error(`${key} ${r.status} ${JSON.stringify(j)}`); return { ok: r.ok, status: r.status, j };
  };
  const shops: Shop[] = []; let nid = 0;
  for (let s = 0; s < o.shops; s++) {
    const keys = Array.from({ length: o.phones }, () => crypto.generateKeyPairSync("ed25519")), pubs = keys.map((k) => hex(k.publicKey.export({ format: "der", type: "spki" }).subarray(-32))), room = "r_" + sha(roomText(pubs[0])).slice(0, 32), holder = "h_" + hex(crypto.randomBytes(16));
    const devs = keys.map((k, i): Dev => ({ key: k.privateKey, pub: pubs[i], room, owner: i === 0, shop: s, due: T0 + rnd() * 20_000, quiet: 0, outbox: 0, known: 0, id: i }));
    db.prepare("INSERT INTO rooms (id, owner, created_at, claim, holder) VALUES (?, ?, ?, ?, ?)").run(room, pubs[0], T0, hex(crypto.randomBytes(32)), holder); devs.forEach((d) => db.prepare("INSERT INTO devices (room, pub, role, status, created_at, seen_at) VALUES (?, ?, ?, 'active', ?, ?)").run(room, d.pub, d.owner ? "owner" : "helper", T0, T0));
    // sales spread over the day with two busy times (morning, evening): twice the usual rate in 4 of 12 hours. A "scale" run looks at a busy hour.
    const slice = o.minutes < o.hours * 60, n = slice ? o.sales * (o.minutes / 60) * (2 / (o.hours + 4)) : o.sales, pending: Shop["pending"] = [], whole = Math.floor(n) + (rnd() < n % 1 ? 1 : 0);
    for (let i = 0; i < whole; i++) { let at: number; do at = rnd() * o.minutes; while (!slice && rnd() > (((at / 60) % 6) < 2 ? 1 : 0.5)); pending.push({ at: T0 + at * 60_000, dev: Math.floor(rnd() * o.phones) }); }
    pending.sort((a, b) => a.at - b.at); made += whole; shops.push({ devs, pending, backupAt: T0 + rnd() * BACKUP_EVERY, changed: false, version: 0, holder });
  }
  // one entry in a sealed letter is about 900 letters long, and each further one about 260 (measured with the real letters)
  const body = (n: number) => `${hex(crypto.randomBytes(32))}.${hex(crypto.randomBytes(24))}.${crypto.randomBytes(Math.ceil((640 + (n - 1) * 260) * 0.75)).toString("base64url")}`;
  const mail = (d: Dev, to: string, n: number) => { const id = hex(crypto.randomBytes(16)); nid++; return { id, from: d.pub, to, body: body(n), sig: hex(crypto.randomBytes(64)) }; };
  const cpu0 = process.cpuUsage(), w0 = performance.now(), end = T0 + o.minutes * 60_000; let step = 0, busyAfter = 0;
  const waitingLetters = new Map<Dev, { m: ReturnType<typeof mail>; n: number }[]>();
  // the event loop: the next phone that is due
  const all = shops.flatMap((s) => s.devs), heap = all.slice().sort((a, b) => a.due - b.due);
  const push = (d: Dev) => { let lo = 0, hi = heap.length; while (lo < hi) { const m = (lo + hi) >> 1; if (heap[m].due <= d.due) lo = m + 1; else hi = m; } heap.splice(lo, 0, d); };
  const last = end + (o.tail ?? 15) * 60_000; // afterwards 15 minutes without sales: does everything arrive?
  while (heap.length) {
    const d = heap.shift()!; vt = Math.round(Math.max(vt, d.due)); if (vt > last) break; const S = shops[d.shop], holder = d.owner ? S.holder : undefined;
    if (o.outage) down = vt >= T0 + o.outage[0] * 60_000 && vt < T0 + o.outage[1] * 60_000;
    // sales made on this phone since it was here last
    for (let i = 0; i < S.pending.length && S.pending[i].at <= vt;) if (S.pending[i].dev === d.id) { S.pending.splice(i, 1); d.outbox++; S.changed = true; } else i++;
    let moved = false, bad = false; const mine = waitingLetters.get(d) ?? [];
    if (d.outbox) { for (const to of d.owner ? S.devs.slice(1) : [S.devs[0]]) mine.push({ m: mail(d, to.pub, d.outbox), n: d.outbox }); d.outbox = 0; }
    while (mine.length) {
      const part = mine.slice(0, 10), r = await call(d, "POST", "/v1/mail", { mails: part.map((x) => x.m) }, holder); if (!r.ok) { bad = true; break; }
      const rec = r.j.receipts as { status: string }[]; already += rec.filter((x) => x.status === "already").length; letters += rec.filter((x) => x.status === "stored").length;
      if (rnd() < o.lose) { bad = true; break; } // the answer got lost: the same letters go again
      mine.splice(0, part.length); moved = true;
    }
    waitingLetters.set(d, mine);
    if (!bad) {
      looks++; const r = await call(d, "GET", "/v1/mail?after=0&limit=20", undefined, holder); if (!r.ok) bad = true;
      else { const got = r.j.mails as { id: string }[]; if (got.length) { moved = true; delivered += got.length; const c = await call(d, "POST", "/v1/mail/confirm", { ids: got.map((m) => m.id) }, holder); if (!c.ok) bad = true; else if (d.owner) { for (const h of S.devs.slice(1)) waitingLetters.set(d, [...(waitingLetters.get(d) ?? []), { m: mail(d, h.pub, got.length), n: got.length }]); } } }
    }
    if (o.backup && d.owner && !bad && S.changed && vt >= S.backupAt) {
      // about ten minutes of entries are new, but the unfinished last part is sent again as a whole: on average half of 60 KB
      const sealed = `${hex(crypto.randomBytes(24))}.${crypto.randomBytes(22_000).toString("base64url")}`, id = sha(sealed), m = `${hex(crypto.randomBytes(24))}.${crypto.randomBytes(1500).toString("base64url")}`;
      const p = await call(d, "POST", "/v1/backup/part", { id, body: sealed }, holder), q = await call(d, "POST", "/v1/backup/commit", { version: ++S.version, body: m, hash: sha(m), parts: [id] }, holder); if (!p.ok || !q.ok) throw new Error("backup refused: " + JSON.stringify([p.j, q.j])); S.changed = false; S.backupAt = vt + BACKUP_EVERY;
    }
    if (bad) { failed++; d.quiet = 0; d.known++; d.due = vt + Math.min(600_000, 4_000 * 2 ** Math.min(d.known, 7)) * (0.85 + rnd() * 0.3); }
    else { d.known = 0; d.quiet = moved ? 0 : d.quiet + 1; d.due = vt + ((waitingLetters.get(d)?.length ?? 0) ? 50 : LOOK[Math.min(d.quiet >> 1, LOOK.length - 1)] * (0.85 + rnd() * 0.3)); const next = S.pending.find((x) => x.dev === d.id); if (next) d.due = Math.min(d.due, Math.max(vt + 1, next.at + (d.owner ? OWNER_WAIT : HELPER_WAIT))); }
    push(d);
    if (o.outage && !down && vt > T0 + o.outage[1] * 60_000 && !drained && ![...waitingLetters.values()].some((x) => x.length)) drained = vt - (T0 + o.outage[1] * 60_000);
    if (++step % 2000 === 0) { const q = (db.prepare("SELECT COUNT(*) AS n FROM mail WHERE taken_at IS NULL").get() as { n: number }).n; maxQueue = Math.max(maxQueue, q); rss = Math.max(rss, process.memoryUsage().rss); if (vt < end) busyAfter = q; }
  }
  const cpu = process.cpuUsage(cpu0), wall = performance.now() - w0, left = (db.prepare("SELECT COUNT(*) AS n FROM mail WHERE taken_at IS NULL").get() as { n: number }).n; Date.now = clock; console.error = quietErr; void busyAfter;
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); vault.exec("PRAGMA wal_checkpoint(TRUNCATE)"); const size = fs.statSync(path.join(dir, "relay.db")).size, vsize = fs.statSync(path.join(dir, "vault.db")).size; db.close(); vault.close(); fs.rmSync(dir, { recursive: true, force: true });
  const req = Object.values(count).reduce((a, b) => a + b, 0); let read = 0, written = 0; for (const [k, n] of Object.entries(count)) { const [a, b] = ROWS[k] ?? [0, 0]; if (k === "POST /v1/mail") { read += a * n; written += b * letters; } else if (k === "POST /v1/mail/confirm") { read += a * n; written += b * delivered; } else { read += a * n; written += b * n; } }
  written += letters * 2; /* the daily cleanup removes each emptied letter later */ ms.sort((a, b) => a - b); const q = (p: number) => +ms[Math.floor(ms.length * p)].toFixed(2);
  return { ...o, sales: o.sales, made, requests: req, looks, letters, read: Math.round(read), written: Math.round(written), kbUp: Math.round(bytes / 1000), dbKB: Math.round(size / 1024), vaultKB: Math.round(vsize / 1024), p50: q(0.5), p95: q(0.95), p99: q(0.99), cpuMsPerReq: +((cpu.user + cpu.system) / 1000 / req).toFixed(2), rssMB: Math.round(rss / 1e6), maxQueue, left, repeats: already, failedRuns: failed, drainedMin: +(drained / 60_000).toFixed(1), reqPerSec: Math.round(req / wall * 1000), wallS: +(wall / 1000).toFixed(0) };
}
const [mode, ...a] = process.argv.slice(2);
void (async () => {
if (mode === "scale") { const [shops, phones, sales, minutes, tail] = a.map(Number); console.log(JSON.stringify(await run({ shops, phones, sales, minutes, tail, hours: 12, lose: 0.02, backup: true }))); }
else if (mode === "outage") { console.log(JSON.stringify(await run({ shops: Number(a[0] ?? 20), phones: 3, sales: 200, minutes: 120, hours: 12, lose: 0.02, outage: [30, 60], backup: false }))); }
else {
  const only = a.map(Number); console.log("phones sales/day | requests/day  rows read  rows written  letters  sent KB  database KB  | p50 ms  p95 ms");
  for (const phones of only.length ? only : [2, 3, 5]) for (const sales of [50, 200, 500]) { const n = 2, r = await run({ shops: n, phones, sales, minutes: 720, hours: 12, lose: 0.02, backup: true }); if (r.left) throw new Error("letters were left: " + r.left); console.log(`${String(phones).padStart(6)} ${String(sales).padStart(9)} | ${[r.requests, r.read, r.written, r.letters, r.kbUp, r.dbKB].map((x) => String(Math.round(x / n)).padStart(11)).join(" ")}  | ${r.p50} ${r.p95}`); }
}
})();
