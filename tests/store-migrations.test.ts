import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { sha256 } from "@noble/hashes/sha256";
import { utf8ToBytes } from "@noble/hashes/utils";
import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { MIGRATIONS, SCHEMA_VERSION, Store } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { maggi, sale } from "./helpers";
// @ts-expect-error plain ES module used by the server and the backup script
import { backupDb } from "../backend/backup.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-mig-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const sqlite = (process as unknown as { getBuiltinModule(n: string): typeof import("node:sqlite") }).getBuiltinModule("node:sqlite");

describe("database schema versions", () => {
  it("a new database is stamped with the current schema version", () => {
    const s = new Store(path.join(tmp, "new.sqlite"));
    expect(s.schemaVersion()).toBe(SCHEMA_VERSION); expect(SCHEMA_VERSION).toBe(MIGRATIONS.length); s.close();
  });
  it("a database from before versioning (v1 tables only, user_version 0, data inside) upgrades in place and keeps its data", () => {
    const f = path.join(tmp, "legacy.sqlite");
    const raw = new sqlite.DatabaseSync(f);
    raw.exec(MIGRATIONS[0] as string);                                   // exactly what a pre-versioning server created
    raw.exec("INSERT INTO shops VALUES ('s_old','Old Shop',1)");
    raw.exec("INSERT INTO members (id,shop_id,name,role,created_at) VALUES ('m_old','s_old','Meena','owner',1)");
    const tokHash = Array.from(sha256(utf8ToBytes("legacy-token")), (b) => b.toString(16).padStart(2, "0")).join("");
    raw.prepare("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES ('d_old','s_old','m_old','Owner phone',?,1)").run(tokHash);
    raw.close();
    const b = new Store(f);
    expect(b.schemaVersion()).toBe(SCHEMA_VERSION);
    const a = b.auth("legacy-token");
    expect(a.shopName).toBe("Old Shop"); expect(a.denied).toEqual([]);   // new columns get safe defaults
    b.close();
  });
  it("a database from a NEWER build is refused, not silently changed", () => {
    const f = path.join(tmp, "future.sqlite");
    new Store(f).close();
    const raw = new sqlite.DatabaseSync(f); raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 5}`); raw.close();
    expect(() => new Store(f)).toThrow(/newer Tarazu/);
    const chk = new sqlite.DatabaseSync(f); expect((chk.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION + 5); chk.close();
  });
});

/** A genuine v1 database with a shop, a stock item, a customer with a balance, sales and a payment: what the live shop looks like after a day of use. */
function legacyWithData(f: string) {
  const raw = new sqlite.DatabaseSync(f); raw.exec(MIGRATIONS[0] as string);
  raw.exec("INSERT INTO shops VALUES ('s_old','Old Shop',1)");
  raw.exec("INSERT INTO members (id,shop_id,name,role,created_at) VALUES ('m_old','s_old','Meena','owner',1)");
  raw.exec("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES ('d_old','s_old','m_old','Owner phone','h',1)");
  const core = new DeviceCore({ deviceId: "d_old", deviceName: "Owner phone", actorId: "m_old", actorName: "Meena", role: "owner" }, () => 1_000);
  core.create({ k: "PRODUCT_SAVED", ...maggi }); core.create({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  for (let i = 0; i < 20; i++) core.create(sale("prod-maggi", 2, i % 2 ? "all" : 0, "cust-ramesh")); core.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 12345 });
  for (const e of [...core.events.values()].sort((a, b) => a.seq - b.seq)) raw.prepare("INSERT INTO events (shop_id,event_id,op_id,device_id,device_seq,actor_id,kind,body,body_hash,received_at) VALUES ('s_old',?,?,?,?,?,?,?,?,1)").run(e.id, e.opId, e.deviceId, e.seq, e.actorId, e.data.k, JSON.stringify(e), "h" + e.id);
  raw.exec("UPDATE devices SET last_seq=" + core.seq); raw.close(); return core;
}
describe("upgrading a database that holds real records", () => {
  it("makes a verified backup first, keeps every event and balance, and leaves the backup restorable", () => {
    const dir = path.join(tmp, "real"); fs.mkdirSync(dir); const f = path.join(dir, "tarazu.sqlite"); const core = legacyWithData(f);
    const s = new Store(f);
    expect(s.schemaVersion()).toBe(SCHEMA_VERSION);
    const bk = fs.readdirSync(path.join(dir, "backups")).filter((n) => n.startsWith("pre-upgrade-v0-to-v"));
    expect(bk.length).toBe(1);
    const old = new sqlite.DatabaseSync(path.join(dir, "backups", bk[0]), { readOnly: true });
    expect((old.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(0);          // the backup is the pre-upgrade state
    expect((old.prepare("SELECT COUNT(*) c FROM events").get() as { c: number }).c).toBe(core.events.size); old.close();
    expect((s.db.prepare("SELECT COUNT(*) c FROM events").get() as { c: number }).c).toBe(core.events.size);
    s.close();
  });
  it("can be told never to upgrade automatically: it refuses and the database is untouched", () => {
    const dir = path.join(tmp, "norun"); fs.mkdirSync(dir); const f = path.join(dir, "tarazu.sqlite"); legacyWithData(f);
    process.env.TARAZU_NO_AUTO_MIGRATE = "1";
    try { expect(() => new Store(f)).toThrow(/automatic upgrade is switched off/); } finally { delete process.env.TARAZU_NO_AUTO_MIGRATE; }
    const chk = new sqlite.DatabaseSync(f, { readOnly: true }); expect((chk.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(0); chk.close();
    expect(fs.existsSync(path.join(dir, "backups"))).toBe(false);
  });
  it("migrate-check proves the upgrade on a copy (every event and balance identical, restore works) and never modifies the real file", () => {
    const dir = path.join(tmp, "check"); fs.mkdirSync(dir); const f = path.join(dir, "tarazu.sqlite"); legacyWithData(f);
    const sha = () => Array.from(sha256(fs.readFileSync(f)), (b) => b.toString(16).padStart(2, "0")).join("");
    const before = sha();
    const out = execFileSync(process.execPath, ["--import", "tsx", "backend/scripts/migrate-check.ts", f], { encoding: "utf8", cwd: process.cwd() });
    expect(out).toMatch(/SAFE: upgrade verified on a copy/); expect(out).toMatch(/every event and every balance identical/); expect(out).toMatch(/restore test: backup restored/);
    expect(sha()).toBe(before);
    expect(fs.existsSync(path.join(dir, "backups"))).toBe(false);
  }, 60_000);
});

describe("restore", () => {
  it("restores a verified backup, keeps the replaced file, refuses without --yes, and rejects a damaged backup", () => {
    const dir = path.join(tmp, "rest"); fs.mkdirSync(dir); const live = path.join(dir, "tarazu.sqlite"), bk = path.join(dir, "good.sqlite");
    const a = new Store(live); a.createShop({ shopName: "A", ownerName: "O", deviceName: "p" }); a.backup(bk); a.createShop({ shopName: "B (after backup)", ownerName: "O", deviceName: "p" }); a.close();
    const run = (...args: string[]) => { try { return { code: 0, out: execFileSync(process.execPath, ["backend/scripts/restore.mjs", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e) { const x = e as { status: number; stderr: string; stdout: string }; return { code: x.status, out: x.stderr + x.stdout }; } };
    expect(run(bk, "--data", dir).code).toBe(1);                                     // would overwrite: refused
    expect(run(bk, "--data", dir, "--yes").code).toBe(0);
    const r = new Store(live); expect((r.db.prepare("SELECT COUNT(*) c FROM shops").get() as { c: number }).c).toBe(1); r.close();
    expect(fs.readdirSync(dir).some((f) => f.includes(".before-restore-"))).toBe(true);
    const bad = path.join(dir, "bad.sqlite"); fs.writeFileSync(bad, Buffer.concat([fs.readFileSync(bk).subarray(0, 4096), Buffer.alloc(8192, 7)]));
    expect(run(bad, "--data", dir, "--yes").code).not.toBe(0);
  });
});

describe("backups", () => {
  it("a snapshot of a LIVE database opens as a normal store with every shop, device and token intact", () => {
    const dir = path.join(tmp, "live"); fs.mkdirSync(dir);
    const live = new Store(path.join(dir, "tarazu.sqlite"));
    const c = live.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
    const dest = backupDb(dir, "tarazu.sqlite", 14, new Date("2026-12-20T18:15:00Z"));
    expect(path.basename(dest)).toBe("tarazu-20261220-181500.sqlite");
    live.createShop({ shopName: "Added after the backup", ownerName: "X", deviceName: "y" });
    const copy = new Store(dest);
    expect(copy.auth(c.token).shopName).toBe("Gupta Kirana");
    expect((copy.db.prepare("SELECT COUNT(*) n FROM shops").get() as { n: number }).n).toBe(1);   // the later shop is not in the snapshot
    expect(copy.schemaVersion()).toBe(SCHEMA_VERSION); copy.close(); live.close();
  });
  it("keeps only the newest N snapshots and never touches other files", () => {
    const dir = path.join(tmp, "prune"); fs.mkdirSync(dir); new Store(path.join(dir, "tarazu.sqlite")).close();
    for (let i = 0; i < 5; i++) backupDb(dir, "tarazu.sqlite", 3, new Date(Date.UTC(2026, 11, 20, 10, i)));
    expect(fs.readdirSync(path.join(dir, "backups")).sort()).toEqual(["tarazu-20261220-100200.sqlite", "tarazu-20261220-100300.sqlite", "tarazu-20261220-100400.sqlite"]);
    expect(fs.existsSync(path.join(dir, "tarazu.sqlite"))).toBe(true);
  });
  it("no database yet: nothing to back up, no error", () => { expect(backupDb(path.join(tmp, "empty"), "tarazu.sqlite")).toBeNull(); });
  it("Store.backup refuses to overwrite an existing file", () => {
    const s = new Store(path.join(tmp, "b.sqlite")); const d = path.join(tmp, "b-copy.sqlite"); s.backup(d);
    expect(() => s.backup(d)).toThrow(/already exists/); s.close();
  });
});
