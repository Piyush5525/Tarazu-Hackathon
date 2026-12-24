// The owner's phone is lost, and the shop moves to a new one. Real relay code on SQLite, real phone databases; fictional shop.
// Money and stock are checked against a book that the test keeps by hand (ledger.ts).
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as engine from "@/core/backup/engine";
import { keysOf, newRecoveryCode, readCode, showCode, type BackupFile } from "@/core/backup/vault";
import { getMeta, putMeta } from "@/core/ledger/db";
import type { Creds, HubState } from "@/core/ledger/hub";
import type { EventData } from "@/core/ledger/types";
import * as remote from "@/core/sync/remote";
import { Expected } from "./ledger";
import { MAGGI, maggi, pay, RAJU, raju, sale, stockIn } from "./shop";
import { join, ownerPhone, Phone, Relay, URL_ } from "./world";

vi.setConfig({ testTimeout: 60_000 });
const CODE = newRecoveryCode();
let relay: Relay, owner: Phone, want: Expected;
beforeEach(async () => {
  relay = new Relay(); owner = await ownerPhone(relay); want = new Expected();
  await owner.make({ ...maggi(100), costPaise: 1500 } as EventData); await owner.make(raju(100_000)); want.came(MAGGI, 100); want.owe(RAJU, 100_000);
});
const sell = async (p: Phone, qty: number, way: "cash" | "upi" | "udhaar" = "cash") => { want.sold(MAGGI, qty, qty * 2000, way, RAJU); return p.make(sale(qty, way)); };
const newPhone = (name = "new phone") => new Phone(name, relay).bind();
async function restore(p: Phone, code = CODE, version?: number) {
  const o = await engine.openBackup(p.ctx, await engine.findBackup(p.ctx, code, URL_), version);
  await p.open(await engine.moveHere(p.ctx, o, p.name)); await p.sync(); return p;
}
const allSynced = async (...p: Phone[]) => { for (const x of p) expect({ who: x.name, ...(await x.counts()) }).toMatchObject({ local: 0, rejected: 0, quarantined: 0 }); };
const round = async (...p: Phone[]) => { for (let i = 0; i < 3; i++) for (const x of p) await x.sync(true); };
const ids = (p: Phone) => p.db.events.toArray().then((r) => r.map((x) => x.id).sort());

describe("the recovery code", () => {
  it("is long, tolerant of how it is typed, and notices a wrong letter", () => {
    const c = newRecoveryCode(), bare = readCode(c)!;
    expect(bare).toHaveLength(28); expect(readCode(" " + c.toLowerCase().replaceAll("-", " "))).toBe(bare); expect(showCode(bare)).toBe(c);
    let missed = 0; for (let i = 0; i < 28; i++) if (readCode(bare.slice(0, i) + (bare[i] === "A" ? "B" : "A") + bare.slice(i + 1))) missed++;
    expect(missed).toBeLessThanOrEqual(1); // two check letters: about 1 wrong letter in 960 slips through, and then no backup is found
    expect(new Set(Array.from({ length: 200 }, newRecoveryCode)).size).toBe(200);
  });
  it("never reaches the relay, and nothing readable does", async () => {
    await sell(owner, 3, "udhaar"); expect((await engine.backupOn(owner.ctx, CODE)).state).toBe("ok");
    const seen = relay.dump() + JSON.stringify(relay.log), k = keysOf(CODE);
    for (const secret of ["Maggi", "Raju", "Meena", "Fictional", CODE, readCode(CODE)!, k.enc, k.claimId.seed, (await owner.cfg())!.id.seed, owner.creds.token]) expect(seen).not.toContain(secret);
    // what stays on the phone makes backups, but cannot move the shop
    expect(JSON.stringify(await engine.backupMeta(owner.db))).not.toContain(k.claimId.seed);
  });
});

describe("backing up", () => {
  it("takes the phone's own settings along, locked like everything else", async () => {
    owner.ctx.prefs = { get: () => ({ "tarazu-lang": "bn", "tarazu-digits": "native" }), put: () => {} }; await sell(owner, 1); await engine.backupOn(owner.ctx, CODE); expect(relay.dump()).not.toContain("tarazu-lang");
    const n = newPhone(); let got: unknown = null; n.ctx.prefs = { get: () => ({}), put: (p) => { got = p; } }; await restore(n); expect(got).toEqual({ "tarazu-lang": "bn", "tarazu-digits": "native" }); want.check(n);
  });
  it("nothing is sent before the owner switches it on", async () => {
    await sell(owner, 1); await owner.sync(); expect((await engine.backupRun(owner.ctx)).state).toBe("off"); expect(relay.log.some((l) => l.path.includes("backup"))).toBe(false);
  });
  it("sends only what is new, and nothing at all when nothing is new", async () => {
    const was = { ...engine.PART }; Object.assign(engine.PART, { rows: 20, small: 0 });
    try {
      for (let i = 0; i < 58; i++) await sell(owner, 1); await engine.backupOn(owner.ctx, CODE); const first = relay.log.filter((l) => l.path === "/v1/backup/part").length; expect(first).toBe(3);
      expect((await engine.backupRun(owner.ctx)).state).toBe("nothing_new"); await sell(owner, 1); expect(await engine.backupRun(owner.ctx)).toMatchObject({ state: "ok", sent: 1 });
      const n = await restore(newPhone()); want.check(n);
    } finally { Object.assign(engine.PART, was); }
  });
  it("small tails are packed together instead of piling up", async () => {
    await engine.backupOn(owner.ctx, CODE); for (let i = 0; i < 12; i++) { await sell(owner, 1); await engine.backupRun(owner.ctx); }
    expect((await engine.backupMeta(owner.db))!.parts).toHaveLength(1); expect((await engine.backupMeta(owner.db))!.version).toBe(13);
    expect((relay.vault.prepare("SELECT COUNT(*) AS n FROM versions").get() as { n: number }).n).toBeLessThanOrEqual(11);
  });
  it("a cut-off backup never replaces the good one, and goes on where it stopped", async () => {
    const was = { ...engine.PART }; Object.assign(engine.PART, { rows: 10, small: 0 });
    try {
      await engine.backupOn(owner.ctx, CODE); const good = await ids(owner); for (let i = 0; i < 40; i++) await sell(owner, 1);
      owner.crashAt = "part_sent"; await expect(engine.backupRun(owner.ctx)).rejects.toThrow(/died/); await owner.restart();
      const a = newPhone(), o = await engine.openBackup(a.ctx, await engine.findBackup(a.ctx, CODE, URL_)); expect(o.manifest.count).toBe(good.length);
      const before = relay.log.filter((l) => l.path === "/v1/backup/part").length; expect((await engine.backupRun(owner.ctx)).state).toBe("ok");
      expect(relay.log.filter((l) => l.path === "/v1/backup/part").length - before).toBe(3); // 40 entries in parts of 10, one had arrived
      want.check(await restore(a));
    } finally { Object.assign(engine.PART, was); }
  });
  it("lost answers: every request is answered into the void once, and there is still one right backup", async () => {
    const lost = new Set<string>(); relay.onReply = (p, r) => { if (p.startsWith("/v1/backup") && !lost.has(p)) { lost.add(p); throw new TypeError("Failed to fetch"); } return r; };
    let r = await engine.backupOn(owner.ctx, CODE); for (let i = 0; i < 6 && r.state !== "ok"; i++) r = await engine.backupRun(owner.ctx);
    expect(r.state).toBe("ok"); expect(lost.size).toBe(3); relay.onReply = undefined; want.check(await restore(newPhone()));
  });
  it("offline is not a problem to report; a full store is", async () => {
    await engine.backupOn(owner.ctx, CODE); await sell(owner, 1); owner.online = false; expect(await engine.backupRun(owner.ctx)).toMatchObject({ state: "offline" }); expect((await engine.backupMeta(owner.db))!.problem).toBeUndefined();
    owner.online = true; relay.env.MAX_SHOP_BYTES = "10"; expect(await engine.backupRun(owner.ctx)).toMatchObject({ state: "problem", detail: "backup_too_big" }); expect((await engine.backupMeta(owner.db))!.okAt).toBeTruthy();
  });
  it("switching it off deletes every copy", async () => {
    await engine.backupOn(owner.ctx, CODE); await engine.backupOff(owner.ctx); expect(relay.dump().includes('"claim":"' + keysOf(CODE).claim + '","hash"')).toBe(false);
    await expect(engine.findBackup(newPhone().ctx, CODE, URL_)).rejects.toMatchObject({ code: "no_backup" });
  });
  it("a new code replaces the old one", async () => {
    await engine.backupOn(owner.ctx, CODE); const second = newRecoveryCode(); await engine.backupOn(owner.ctx, second);
    await expect(engine.findBackup(newPhone().ctx, CODE, URL_)).rejects.toMatchObject({ code: "no_backup" }); want.check(await restore(newPhone(), second));
  });
  it("switching the internet connection off can keep the backup", async () => {
    await engine.backupOn(owner.ctx, CODE); await remote.turnOff(owner.ctx, true); await sell(owner, 2); expect((await engine.backupRun(owner.ctx)).state).toBe("ok"); const n = await restore(newPhone()); want.check(n); expect((await n.cfg())!.status).toBe("off");
  });
});

describe("the owner loses the phone", () => {
  it("everything comes back on a new phone: stock, sales, customers, dues, payments, costs, returns, batches", async () => {
    const s = await sell(owner, 5); await sell(owner, 4, "upi"); await sell(owner, 10, "udhaar"); await owner.make(pay(5000)); want.paid(RAJU, 5000, "cash"); await owner.make(stockIn(30)); want.came(MAGGI, 30);
    await owner.make({ k: "REVERSAL", targetId: s.id } as EventData, { reason: "returned" }); want.cancelled(MAGGI, 5, 10_000, "cash");
    await owner.make({ k: "STOCK_IN", productId: MAGGI, qtyBase: 12, costPaise: 1400, batch: { batchId: "b1", lot: "L1", expiry: { kind: "expiry", raw: "2027-06-30", source: "manual", verified: true } } } as EventData); want.came(MAGGI, 12);
    want.check(owner); await engine.backupOn(owner.ctx, CODE); const n = await restore(newPhone()); want.check(n);
    const bare = async (p: Phone) => (await p.db.events.toArray()).map((r) => [r.n, r.ev]); expect(await bare(n)).toEqual(await bare(owner));
    expect(n.creds.deviceId).not.toBe(owner.creds.deviceId); expect(n.creds.memberId).toBe(owner.creds.memberId); await sell(n, 1); want.check(n);
  });
  it("a wrong code opens nothing and changes nothing", async () => {
    await engine.backupOn(owner.ctx, CODE); const n = newPhone();
    await expect(engine.findBackup(n.ctx, "ABCD-EFGH", URL_)).rejects.toThrow("bad_recovery_code"); await expect(engine.findBackup(n.ctx, newRecoveryCode(), URL_)).rejects.toMatchObject({ code: "no_backup" });
    expect(await getMeta(n.db, "creds")).toBeUndefined(); expect((await owner.sync()).state).toBe("ok");
  });
  it("a damaged backup is refused as a whole; an earlier good one can be chosen", async () => {
    await engine.backupOn(owner.ctx, CODE); const early = new Expected(); early.came(MAGGI, 100); early.owe(RAJU, 100_000); await sell(owner, 1); await engine.backupRun(owner.ctx);
    const v2 = JSON.parse((relay.vault.prepare("SELECT parts FROM versions WHERE version = 2").get() as { parts: string }).parts) as string[];
    relay.vault.prepare("UPDATE parts SET body = substr(body, 1, 60) || 'AAAA' || substr(body, 65) WHERE id = ?").run(v2[0]);
    const n = newPhone(), f = await engine.findBackup(n.ctx, CODE, URL_); await expect(engine.openBackup(n.ctx, f).then((o) => engine.moveHere(n.ctx, o, "x"))).rejects.toThrow("damaged");
    expect(await n.db.events.count()).toBe(0); expect(await getMeta(n.db, "creds")).toBeUndefined(); expect((await owner.sync()).state).toBe("ok"); // the old phone is still the main phone
    early.check(await restore(n, CODE, 1));
    // the old phone still had the later sale: it comes back, but only with the owner's yes
    await owner.sync(); await n.sync(); expect((await n.hub()).state.held).toHaveLength(1); early.check(n);
    const h = await n.hub(); expect(await h.answerHeld(true)).toEqual({ added: 1, left: 0 }); await n.load(); want.check(n);
  });
  it("a damaged table of contents, a swapped part and a missing part are noticed", async () => {
    await engine.backupOn(owner.ctx, CODE); const n = newPhone(), f = await engine.findBackup(n.ctx, CODE, URL_);
    relay.vault.exec("DELETE FROM parts"); await expect(engine.openBackup(n.ctx, f).then((o) => engine.moveHere(n.ctx, o, "x"))).rejects.toThrow("damaged");
    relay.vault.exec("UPDATE versions SET body = substr(body, 1, 60) || 'AAAA' || substr(body, 65)"); await expect(engine.openBackup(n.ctx, f)).rejects.toThrow("damaged");
  });
  it.each(["fetched", "taken", "storing"])("the new phone stops while restoring (%s): start again, one shop, no doubles", async (at) => {
    await sell(owner, 7); await engine.backupOn(owner.ctx, CODE); const n = newPhone(); n.crashAt = at; await expect(restore(n)).rejects.toThrow(/died/); await n.restart();
    expect(await getMeta(n.db, "creds")).toBeUndefined(); expect(await n.db.events.count()).toBe(0); await restore(n); want.check(n); expect((await owner.sync()).state).toBe("moved");
  });
  it("the internet drops during the restore: nothing half-done stays", async () => {
    await engine.backupOn(owner.ctx, CODE); const n = newPhone(); relay.onReply = (p, r) => { if (p === "/v1/restore/part") throw new TypeError("Failed to fetch"); return r; };
    await expect(restore(n)).rejects.toMatchObject({ kind: "network" }); expect(await n.db.events.count()).toBe(0); relay.onReply = undefined; want.check(await restore(n));
  });
  it("the answer to 'this is the main phone now' is lost: still one move", async () => {
    await engine.backupOn(owner.ctx, CODE); let once = true; relay.onReply = (p, r) => { if (p === "/v1/restore/take" && once) { once = false; throw new TypeError("Failed to fetch"); } return r; };
    const n = await restore(newPhone()); expect((await n.hub()).state.gen).toBe(2); expect((await n.sync()).state).toBe("ok");
  });
  it("a second restore on the same phone is refused; on a third phone it moves the shop on", async () => {
    await engine.backupOn(owner.ctx, CODE); const n = await restore(newPhone()); await expect(restore(n)).rejects.toThrow("already_in_a_shop");
    await sell(n, 2); expect((await engine.backupRun(n.ctx)).state).toBe("ok"); const third = await restore(newPhone("third")); want.check(third); expect((await n.sync()).state).toBe("moved"); expect((await third.sync()).state).toBe("ok");
  });
  it("an older backup never wins over a newer one", async () => {
    await engine.backupOn(owner.ctx, CODE); const n = newPhone(), o = await engine.openBackup(n.ctx, await engine.findBackup(n.ctx, CODE, URL_));
    await sell(owner, 3); await engine.backupRun(owner.ctx); await expect(engine.moveHere(n.ctx, o, "x")).rejects.toMatchObject({ code: "newer_backup" }); expect(await getMeta(n.db, "creds")).toBeUndefined(); want.check(await restore(n));
  });
});

describe("helpers after the shop moved", () => {
  it("a helper goes on without connecting again, and entries made after the backup are not lost", async () => {
    const h = await join(owner, "Ravi"); await sell(h, 2); await round(h, owner); await engine.backupOn(owner.ctx, CODE);
    // after the backup: the helper sells and is answered; the owner sells and the helper hears of it; then the phone is lost
    await sell(h, 3, "udhaar"); await sell(owner, 4); await round(h, owner); await allSynced(h); want.check(h);
    await sell(h, 1); // and one that nobody has seen yet
    const n = await restore(newPhone()); await round(n, h, n); want.check(n); want.check(h); await allSynced(h); expect((await n.hub()).state.held ?? []).toHaveLength(0);
    expect((await ids(h)).length).toBe((await ids(n)).length);
    await sell(n, 1); await sell(h, 1); await round(h, n); want.check(n); want.check(h); await allSynced(h);
  });
  it("a letter that was under way to the old phone reaches the new one", async () => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); await sell(h, 5); await h.sync(); expect((await h.counts()).atRelay).toBe(1);
    const n = await restore(newPhone()); await round(n, h); want.check(n); want.check(h); await allSynced(h);
  });
  it("letters of the old phone that arrive late do not mark anything as synced", async () => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); await sell(h, 5); await h.sync(); await owner.sync(); // the owner's answer waits at the relay
    const n = await restore(newPhone()); await h.sync(); expect((await h.counts()).local).toBe(1); await round(n, h); want.check(n); await allSynced(h);
  });
  it("two helpers: what only the other one still has is given back and proven by its signature", async () => {
    const a = await join(owner, "Ravi"), b = await join(owner, "Sita"); await engine.backupOn(owner.ctx, CODE); await sell(b, 6); await sell(owner, 2); await round(b, owner, a); want.check(a);
    const n = await restore(newPhone()); await round(a, n); want.check(n); // Sita's phone has not been online since
    await round(b, n, a); want.check(b); want.check(a); await allSynced(a, b); expect((await n.hub()).state.held ?? []).toHaveLength(0);
  });
  it.each([["sums that do not fit", "invalid"], ["another time", "unsigned"]])("entries that were changed on the way are not taken (%s)", async (_what, why) => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); const s = await owner.make(sale(2, "cash")); await round(owner, h);
    await h.db.events.where("id").equals(s.id).modify((r) => { if (why === "invalid") (r.ev.data as { totalPaise: number }).totalPaise = 1; else r.ev.at += 1; });
    const n = await restore(newPhone()); await round(h, n); want.check(n); expect((await n.hub()).state.held).toMatchObject([{ why, from: "Ravi" }]);
  });
  it("costs stay hidden from the helper, and come back when the old phone is found", async () => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); const s = await owner.make({ k: "STOCK_IN", productId: MAGGI, qtyBase: 10, costPaise: 1700 } as EventData); want.came(MAGGI, 10); await round(owner, h);
    expect(JSON.stringify(await h.state(s.id))).not.toMatch(/costPaise|sigx/); const n = await restore(newPhone()); await round(h, n); want.check(n); expect((await n.state(s.id))!.ev.data).not.toHaveProperty("costPaise");
    await owner.sync(); await n.sync(); expect((await n.state(s.id))!.ev.data).toMatchObject({ costPaise: 1700 }); expect((await n.hub()).state.held ?? []).toHaveLength(0);
  });
  it("a removed helper stays removed, even when the backup is older than the removal", async () => {
    const h = await join(owner, "Ravi"), id = h.creds.deviceId; await engine.backupOn(owner.ctx, CODE); await owner.ctx.lock(async () => { await (await owner.hub()).revoke(id); }); await owner.sync();
    const n = await restore(newPhone()); await n.sync(); expect((await n.hub()).state.devices.find((d) => d.id === id)!.revoked).toBe(true);
    await h.make(sale(9, "cash")); expect((await h.sync()).state).toBe("revoked"); await n.sync(); want.check(n);
    await expect(engine.findBackup(h.ctx, CODE.replace(/.$/, (x) => (x === "A" ? "B" : "A")), URL_)).rejects.toThrow();
  });
  it("a helper who joined after the backup waits for the owner's yes and keeps every entry", async () => {
    await engine.backupOn(owner.ctx, CODE); const h = await join(owner, "Ravi"), dev = h.creds.deviceId; await sell(h, 3); await round(h, owner); const n = await restore(newPhone()); await h.sync(); await h.sync(); await n.sync();
    const j = (await n.hub()).state.joins!; expect(j).toMatchObject([{ name: "Ravi", known: { deviceId: dev } }]); expect(n.book.stock.get(MAGGI)?.value).toBe(100);
    await remote.answerJoin(n.ctx, j[0].pub, true); await round(n, h, n); want.check(n); want.check(h); await allSynced(h);
  });
  it("the owner says no to such a phone: it is removed, and nothing of it counts", async () => {
    await engine.backupOn(owner.ctx, CODE); const h = await join(owner, "Ravi"); await h.make(sale(3, "cash")); await round(h, owner); const n = await restore(newPhone()); await h.sync(); await h.sync(); await n.sync();
    await remote.answerJoin(n.ctx, (await n.hub()).state.joins![0].pub, false); await n.sync(); expect((await h.sync()).state).toBe("revoked"); await n.sync(); want.check(n);
  });
  it("a helper cannot act as the main phone or read a backup with its own key", async () => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); const cfg = (await h.cfg())!;
    for (const [m, p, b] of [["POST", "/v1/backup/setup", { claim: "a".repeat(64), holder: "h_" + "1".repeat(32) }], ["GET", "/v1/backup", undefined], ["POST", "/v1/backup/delete", {}]] as const) await expect(remote.call(h.ctx, cfg, m, p, b)).rejects.toMatchObject({ code: "owner_only" });
    await expect(remote.call(h.ctx, cfg, "GET", "/v1/restore/versions")).rejects.toMatchObject({ code: "no_backup" }); await expect(remote.call(h.ctx, cfg, "POST", "/v1/restore/take", { holder: "h_" + "1".repeat(32), base: 0, seen: 99 })).rejects.toMatchObject({ code: "no_backup" });
  });
});

describe("the old phone comes back", () => {
  it("writes no more, hands over what it had, and only the owner's yes puts it in the book", async () => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); const n = await restore(newPhone()); await round(n, h);
    const late = await owner.make(sale(8, "cash")); await owner.make(pay(3000)); // the old phone was only offline, and somebody went on using it
    expect((await owner.sync()).state).toBe("moved"); expect((await owner.hub()).state.movedAway).toMatchObject({ left: 2 }); expect((await owner.sync()).state).toBe("moved"); await round(n, h); want.check(n); want.check(h);
    expect(await (await n.hub()).heldNow()).toMatchObject([{ why: "old_phone" }, { why: "old_phone" }]);
    expect(await (await n.hub()).answerHeld(true)).toEqual({ added: 2, left: 0 }); want.sold(MAGGI, 8, 16_000, "cash"); want.paid(RAJU, 3000, "cash"); await n.load(); await round(n, h); want.check(n); want.check(h);
    await owner.sync(); await n.sync(); expect(await (await n.hub()).heldNow()).toHaveLength(0); expect((await ids(n)).filter((x) => x === late.id)).toHaveLength(1);
  });
  it("the owner says no: kept aside, not counted, not asked again", async () => {
    await engine.backupOn(owner.ctx, CODE); const n = await restore(newPhone()); await owner.make(sale(8, "cash")); await owner.sync(); await n.sync(); expect(await (await n.hub()).answerHeld(false)).toEqual({ added: 0, left: 1 }); await n.load(); want.check(n); expect((await n.hub()).state.leftOut).toHaveLength(1);
  });
  it("cannot back up over the new phone, cannot invite, and answers no helper on the direct link", async () => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); await restore(newPhone()); await owner.make(sale(1, "cash")); expect((await engine.backupRun(owner.ctx)).state).toBe("moved"); await expect(remote.invite(owner.ctx)).rejects.toThrow();
    expect((await (await owner.hub()).handle({ op: "pull", token: h.creds.token, after: 0, limit: 5 })).status).toBe(409);
  });
  it("two phones with the same shop never both count as the main phone", async () => {
    await engine.backupOn(owner.ctx, CODE); const a = newPhone("A"), b = newPhone("B"), oa = await engine.openBackup(a.ctx, await engine.findBackup(a.ctx, CODE, URL_)), ob = await engine.openBackup(b.ctx, await engine.findBackup(b.ctx, CODE, URL_));
    const r = await Promise.all([engine.moveHere(a.ctx, oa, "A"), engine.moveHere(b.ctx, ob, "B")]); await a.open(r[0]); await b.open(r[1]);
    const states = [(await owner.sync()).state, (await a.sync()).state, (await b.sync()).state]; expect(states.filter((s) => s === "ok")).toHaveLength(1); expect(states.filter((s) => s === "moved")).toHaveLength(2);
  });
});

describe("other ways", () => {
  it("a backup file restores the shop, and an old file does not win over a newer online backup", async () => {
    await sell(owner, 2); await engine.backupOn(owner.ctx, CODE); await sell(owner, 1); const old = JSON.stringify(await engine.backupFile(owner.ctx)); expect(old).not.toContain("Maggi");
    expect(() => engine.findInFile(newRecoveryCode(), old)).toThrow("wrong_code"); expect(() => engine.findInFile(CODE, old.replace('"format"', '"x"'))).toThrow("not_a_backup");
    const n = newPhone(), o = await engine.openBackup(n.ctx, engine.findInFile(CODE, old)); await n.open(await engine.moveHere(n.ctx, o, "n")); want.check(n); expect((await engine.backupRun(n.ctx)).state).toBe("ok"); expect((await owner.sync()).state).toBe("moved");
    await sell(n, 1); await engine.backupRun(n.ctx); const t = newPhone("t"); await expect(engine.openBackup(t.ctx, engine.findInFile(CODE, old)).then((x) => engine.moveHere(t.ctx, x, "t"))).rejects.toMatchObject({ code: "newer_backup" });
  });
  it("a file whose content was changed is refused", async () => {
    await engine.backupOn(owner.ctx, CODE); const f = await engine.backupFile(owner.ctx), bad: BackupFile = { ...f, parts: f.parts.map((p) => ({ ...p, body: p.body.slice(0, 60) + "AAAA" + p.body.slice(64) })) };
    const n = newPhone(); await expect(engine.openBackup(n.ctx, engine.findInFile(CODE, JSON.stringify(bad))).then((o) => engine.moveHere(n.ctx, o, "n"))).rejects.toThrow("damaged");
  });
  it("a shop from the app version before backups can switch it on; entries a later app wrote are not half-read", async () => {
    // before: no holder, no generation, owner entries without a signature
    const old = await ownerPhone(relay, "Old Shop"); await old.db.events.toCollection().modify(() => undefined); await old.make(maggi(5)); await old.db.events.toCollection().modify((r) => { delete r.ev.sig; delete r.ev.sigx; });
    const code = newRecoveryCode(); expect((await engine.backupOn(old.ctx, code)).state).toBe("ok"); const n = await restore(newPhone(), code); expect(n.book.stock.get(MAGGI)?.value).toBe(5);
    await owner.db.events.toCollection().last((r) => owner.db.events.update(r!.n!, { ev: { ...r!.ev, data: { k: "FROM_THE_FUTURE" } } as never })); await engine.backupOn(owner.ctx, CODE); await expect(restore(newPhone("m"))).rejects.toThrow("newer_app");
  });
  it("a restored shop that was itself restored: helpers that were away for both moves lose nothing", async () => {
    const h = await join(owner, "Ravi"); await engine.backupOn(owner.ctx, CODE); await sell(owner, 1); await round(owner, h); const n = await restore(newPhone()); await sell(n, 2); await n.sync(); await engine.backupRun(n.ctx); await sell(h, 3);
    const t = await restore(newPhone("third")); await round(h, t); want.check(t); want.check(h); await allSynced(h);
  });
  it("the shop record says when the shop came here and from which backup", async () => {
    await engine.backupOn(owner.ctx, CODE); const n = await restore(newPhone()); expect(await getMeta(n.db, "movedHere")).toMatchObject({ count: 2 }); const st = (await getMeta<HubState>(n.db, "hub"))!; expect(st.devices.filter((d) => d.replaced)).toHaveLength(1); expect(((await getMeta<Creds>(n.db, "creds"))!).role).toBe("owner"); await putMeta(n.db, "x", 1);
  });
});
