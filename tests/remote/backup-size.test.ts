// A large shop: how many bytes an entry takes in the locked backup, and that a full-size part passes the relay's own limits.
import "fake-indexeddb/auto";
import { expect, it } from "vitest";
import * as engine from "@/core/backup/engine";
import { newRecoveryCode } from "@/core/backup/vault";
import { signEvent } from "@/core/sync/crypto";
import { uid } from "@/core/ledger/device";
import type { Ev } from "@/core/ledger/types";
import { MAGGI, maggi, raju, sale } from "./shop";
import { ownerPhone, Phone, Relay, URL_ } from "./world";
it("4,000 entries are backed up, restored and stay small", async () => {
  const relay = new Relay(), owner = await ownerPhone(relay), code = newRecoveryCode(), seed = (await owner.cfg())!.id.seed; await owner.make(maggi(100_000)); await owner.make(raju());
  const base = (await owner.db.events.toArray())[1].ev, N = 4000, rows = Array.from({ length: N }, (_, i) => { const id = uid(), ev = signEvent({ ...base, id, opId: id, seq: i + 3, at: base.at + i * 60_000, vv: { [base.deviceId]: i + 3 }, data: sale(1 + (i % 7), (["cash", "upi", "udhaar"] as const)[i % 3]) } as Ev, seed); return { id, deviceId: ev.deviceId, seq: ev.seq, delivery: "synced" as const, ev }; });
  await owner.db.events.bulkAdd(rows); const t = performance.now(), r = await engine.backupOn(owner.ctx, code); expect(r).toMatchObject({ state: "ok" }); const made = performance.now() - t;
  const b = (await engine.backupMeta(owner.db))!, biggest = Math.max(...b.parts.map((p) => p.bytes)), per = b.bytes! / (N + 2);
  const n = new Phone("new", relay).bind(), t2 = performance.now(); await n.open(await engine.moveHere(n.ctx, await engine.openBackup(n.ctx, await engine.findBackup(n.ctx, code, URL_)), "n")); const back = performance.now() - t2;
  await owner.load(); expect(n.book.stock.get(MAGGI)?.value).toBe(owner.book.stock.get(MAGGI)?.value); expect(per).toBeLessThan(450);
  console.log(JSON.stringify({ parts: b.parts.length, biggestPart: biggest, bytesPerEntry: Math.round(per), backupMs: Math.round(made), restoreMs: Math.round(back) }));
}, 60_000);
