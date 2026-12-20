import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { sha256 } from "@noble/hashes/sha256";
import { utf8ToBytes } from "@noble/hashes/utils";
import { afterAll, describe, expect, it } from "vitest";
import { MIGRATIONS, SCHEMA_VERSION, Store } from "@/backend/store";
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
