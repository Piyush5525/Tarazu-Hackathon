// Prove an upgrade is safe BEFORE it touches the real database. Never writes to the database you point it at.
//   npx tsx backend/scripts/migrate-check.ts data/tarazu.sqlite
// 1. integrity check  2. verified backup  3. upgrade a COPY  4. compare shops, members, devices, every event byte for byte, and every balance
//    (stock + customer dues, per shop, computed by the same project() the phones use)  5. restore the backup into a scratch file and compare again
// 6. print rollback instructions.  Exit code 1 if anything differs.
import crypto from "node:crypto"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { project } from "../../shared/core/ledger/project";
import type { Ev } from "../../shared/core/ledger/types";
import { MIGRATIONS, Store } from "../src/store";

const src = path.resolve(process.argv[2] ?? "data/tarazu.sqlite");
if (!fs.existsSync(src)) { console.error("no such database: " + src); process.exit(2); }
const sqlite = (process as unknown as { getBuiltinModule(n: string): typeof import("node:sqlite") }).getBuiltinModule("node:sqlite");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-migcheck-"));
type Snap = { version: number; counts: Record<string, number>; shops: Record<string, { name: string; events: number; eventsHash: string; stock: Record<string, number>; due: Record<string, number>; conflicts: number }>; integrity: string };

function snapshot(file: string): Snap {
  const db = new sqlite.DatabaseSync(file, { readOnly: true });
  const one = (q: string) => db.prepare(q).get() as Record<string, number | string>;
  const version = Number(one("PRAGMA user_version").user_version), has = (t: string) => Number(one(`SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='${t}'`).c) > 0;
  const counts: Record<string, number> = {}; for (const t of ["shops", "members", "devices", "invites", "events", "quarantine"]) counts[t] = has(t) ? Number(one(`SELECT COUNT(*) c FROM ${t}`).c) : 0;
  const shops: Snap["shops"] = {};
  for (const s of db.prepare("SELECT id, name FROM shops ORDER BY id").all() as { id: string; name: string }[]) {
    const rows = db.prepare("SELECT body FROM events WHERE shop_id=? ORDER BY cursor").all(s.id) as { body: string }[];
    const book = project(rows.map((r) => JSON.parse(r.body) as Ev));
    shops[s.id] = { name: s.name, events: rows.length, eventsHash: crypto.createHash("sha256").update(rows.map((r) => r.body).join("\n")).digest("hex"),
      stock: Object.fromEntries([...book.stock].map(([k, v]) => [k, v.value]).sort()), due: Object.fromEntries([...book.due].map(([k, v]) => [k, v.value]).sort()), conflicts: book.conflicts.length };
  }
  const integrity = String((one("PRAGMA integrity_check") as Record<string, string>).integrity_check);
  db.close(); return { version, counts, shops, integrity };
}
const sameData = (a: Snap, b: Snap) => {
  const bad: string[] = [];
  for (const t of Object.keys(a.counts)) if (a.counts[t] !== b.counts[t]) bad.push(`${t}: ${a.counts[t]} -> ${b.counts[t]}`);
  if (JSON.stringify(a.shops) !== JSON.stringify(b.shops)) bad.push("per-shop events or balances differ");
  if (b.integrity !== "ok") bad.push("integrity_check: " + b.integrity);
  return bad;
};

const before = snapshot(src);
console.log(`source: ${src}\n  schema ${before.version} -> this build needs ${MIGRATIONS.length}; integrity ${before.integrity}; ${JSON.stringify(before.counts)}`);
const backupFile = path.join(tmp, "backup.sqlite");
{ const raw = new sqlite.DatabaseSync(src, { readOnly: true }); raw.exec(`VACUUM INTO '${backupFile.replace(/'/g, "''")}'`); raw.close(); }
const problems: string[] = [];
const bk = snapshot(backupFile); problems.push(...sameData(before, bk).map((x) => "backup: " + x));
console.log(`backup verified: ${sameData(before, bk).length === 0 ? "identical data, integrity ok" : "DIFFERS"}`);
const copy = path.join(tmp, "upgrade-copy.sqlite"); fs.copyFileSync(backupFile, copy);
const st = new Store(copy); st.close();
const after = snapshot(copy); problems.push(...sameData(before, after).map((x) => "upgraded copy: " + x));
console.log(`upgraded copy: schema ${after.version}; shops ${after.counts.shops}, members ${after.counts.members}, devices ${after.counts.devices}, events ${after.counts.events}; ${sameData(before, after).length === 0 ? "every event and every balance identical" : "DIFFERS"}`);
for (const [id, s] of Object.entries(after.shops)) console.log(`  shop ${id} "${s.name}": ${s.events} events, ${Object.keys(s.stock).length} stock lines, ${Object.keys(s.due).length} customer balances, ${s.conflicts} conflicts`);
const restored = path.join(tmp, "restored.sqlite"); fs.copyFileSync(backupFile, restored);
const rs = snapshot(restored); problems.push(...sameData(before, rs).map((x) => "restore: " + x));
console.log(`restore test: ${sameData(before, rs).length === 0 ? "backup restored into a scratch file and matches the original" : "DIFFERS"}`);
const live = snapshot(src); if (JSON.stringify(live) !== JSON.stringify(before)) problems.push("the source database changed while checking");
console.log(`source untouched: ${JSON.stringify(live) === JSON.stringify(before)}`);
console.log(`\nROLLBACK (if an upgrade ever goes wrong): stop the server; keep the broken file (rename it); copy the newest data/backups/pre-upgrade-*.sqlite (or manual-*.sqlite) back to ${path.basename(src)}; delete ${path.basename(src)}-wal and -shm; start the previous build.`);
fs.rmSync(tmp, { recursive: true, force: true });
if (problems.length) { console.error("\nNOT SAFE:\n - " + problems.join("\n - ")); process.exit(1); }
console.log("\nSAFE: upgrade verified on a copy; nothing was written to the real database.");
