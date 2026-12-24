// The shop moves to a new phone at any moment: random sales, payments, lost requests, phones that stop, backups and restores.
// Afterwards every phone and the test's own book must agree, whatever happened. The seed is in the test's name, so a failure can be repeated.
import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import * as engine from "@/core/backup/engine";
import { newRecoveryCode } from "@/core/backup/vault";
import { Expected } from "./ledger";
import { MAGGI, maggi, pay, RAJU, raju, sale } from "./shop";
import { join, ownerPhone, Phone, Relay, URL_ } from "./world";

vi.setConfig({ testTimeout: 60_000 });
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const SEEDS = Number(process.env.RECOVERY_SEEDS ?? 10), FIRST = Number(process.env.RECOVERY_FIRST ?? 1);

it.each(Array.from({ length: SEEDS }, (_, i) => FIRST + i))("seed %i", async (seed) => {
  const r = rng(seed), pick = <T,>(l: T[]) => l[Math.floor(r() * l.length)], relay = new Relay(), code = newRecoveryCode(), want = new Expected();
  let owner = await ownerPhone(relay), moves = 0; const old: Phone[] = [];
  await owner.make(maggi(1000)); await owner.make(raju(100_000)); want.came(MAGGI, 1000); want.owe(RAJU, 100_000);
  const helpers = [await join(owner, "Ravi"), await join(owner, "Sita")]; await engine.backupOn(owner.ctx, code);
  const quiet = async (f: () => Promise<unknown>, p: Phone) => { try { await f(); } catch (e) { if (!/the phone died/.test((e as Error).message)) throw e; await p.restart(); } };
  for (let i = 0; i < 45; i++) {
    const p = pick([owner, ...helpers]), x = r();
    relay.onReply = r() < 0.12 ? () => { throw new TypeError("Failed to fetch"); } : undefined;
    if (x < 0.4) { const q = 1 + Math.floor(r() * 5), way = pick(["cash", "upi", "udhaar"] as const); await p.make(sale(q, way)); want.sold(MAGGI, q, q * 2000, way, RAJU); }
    else if (x < 0.48) { await p.make(pay(700, "upi")); want.paid(RAJU, 700, "upi"); }
    else if (x < 0.85) { if (r() < 0.2) p.crashAt = pick(["collected", "uploaded", "downloaded", "applying", "applied", "judged", "answered"]); await quiet(() => p.sync(r() < 0.3), p); p.crashAt = null; }
    else if (x < 0.95) { if (r() < 0.2) owner.crashAt = pick(["part_sent", "committed"]); await quiet(() => engine.backupRun(owner.ctx), owner); owner.crashAt = null; }
    else if (moves < 3) {
      relay.onReply = undefined; const n = new Phone("owner" + ++moves, relay).bind(), go = async () => { const o = await engine.openBackup(n.ctx, await engine.findBackup(n.ctx, code, URL_)); await n.open(await engine.moveHere(n.ctx, o, n.name)); };
      if (r() < 0.4) { n.crashAt = pick(["fetched", "taken", "storing"]); await quiet(go, n); } if (!n.core) await go(); old.push(owner); owner = n;
    }
  }
  relay.onReply = undefined;
  // everybody comes back; the owner says yes to what the old phones still had
  for (let i = 0; i < 4; i++) { for (const p of [...old, owner, ...helpers, owner, ...helpers]) await p.sync(true); await (await owner.hub()).answerHeld(true); await owner.load(); }
  want.check(owner); for (const h of helpers) { want.check(h); expect(await h.counts()).toMatchObject({ local: 0, rejected: 0, quarantined: 0 }); }
  const all = (await owner.db.events.toArray()).map((e) => e.ev.opId); expect(new Set(all).size).toBe(all.length);
  for (const o of old) expect((await o.cfg())!.status).toBe("moved"); expect((await owner.hub()).state.gen ?? 1).toBeGreaterThanOrEqual(1 + moves);
});
