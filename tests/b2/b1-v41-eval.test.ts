// Held-out end-to-end evaluation of classifier predictions through the real guarded pipeline (TaraGateway = B1.1 safety + B2 binding + command preview).
// Opt-in: B1_EVAL_IN=<dir with cases.jsonl + fixture.json> B1_EVAL_OUT=<dir>. It reads NO expected labels, never confirms a preview, and uses an isolated in-memory shop.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { TaraGateway } from "@/ai/tara/b2/gateway";
import { DraftStore } from "@/ai/tara/b2/session";
import { assessCommand } from "@/ai/tara/safety";
import { D, clock, makeShop, ok } from "../shop/harness";

const IN = process.env.B1_EVAL_IN, OUT = process.env.B1_EVAL_OUT;
describe.skipIf(!IN || !OUT)("B1 V4.1 guarded evaluation", () => {
  it("runs every case, previews at most, mutates nothing", async () => {
    const fx = JSON.parse(fs.readFileSync(path.join(IN!, "fixture.json"), "utf8")), raw = fs.readFileSync(path.join(IN!, "cases.jsonl")), cases = raw.toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    // network and messaging primitives are replaced with counters: any use is a failure
    const g = globalThis as Record<string, unknown>, calls: string[] = [], saved: Record<string, unknown> = {};
    for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]) { saved[k] = g[k]; g[k] = function () { calls.push(k); throw new Error("external call: " + k); }; }
    clock.now = Date.UTC(2025, 0, 10, 6, 30);
    try {
      const s = await makeShop(), o = s.owner, ids: Record<string, string> = {};
      for (const [i, p] of (fx.products as { name: string; aliases: string[]; unit: string; salePricePaise: number; stock: number }[]).entries()) {
        const weight = p.unit === "kg", r = ok(await o.cmd.setupProduct({ draftId: D(i + 1), name: p.name, aliases: [p.name.toLowerCase(), ...p.aliases], baseUnit: weight ? "g" : "pc", unitLabel: p.unit, ratePaise: p.salePricePaise, rateBase: weight ? 1000 : 1 }));
        ids[p.name] = r.productId; ok(await o.cmd.receive({ draftId: D(20 + i), productId: r.productId, qtyBase: weight ? p.stock * 1000 : p.stock }));
      }
      // B1.2 fixture: the fixture's aliases become OWNER-VERIFIED aliases through the real command (the v1 harness could not represent them)
      let aliasN = 0;
      for (const [i, c] of (fx.customers as { name: string; aliases?: string[]; balancePaise: number }[]).entries()) {
        o.make({ k: "CUSTOMER_SAVED", customerId: "cust-" + c.name.toLowerCase(), name: c.name, isNew: true, openingDuePaise: c.balancePaise } as never);
        for (const a of c.aliases ?? []) ok(await o.cmd.setCustomerAlias({ opId: D(80 + aliasN++), customerId: "cust-" + c.name.toLowerCase(), alias: a }));
      }
      const receiptRefs: Record<string, string> = {};
      for (const [i, r] of (fx.receipts as { id: string; product: string; quantity: number }[]).entries()) { const weight = fx.products.find((p: { name: string; unit: string }) => p.name === r.product).unit === "kg"; const sale = ok(await o.cmd.completeSale({ saleId: D(60 + i), paid: "full", lines: [{ productId: ids[r.product], qtyBase: weight ? r.quantity * 1000 : r.quantity }], pay: { method: "cash" }, allowUnbatched: true } as never)); receiptRefs[r.id] = (sale as unknown as { events: { id: string }[] }).events[0].id; }
      await o.sync(); await s.helper.sync();
      const snap = () => JSON.stringify([...o.book.events.map((e) => e.id), [...o.book.stock].map(([k, v]) => [k, v.value]), [...o.book.due].map(([k, v]) => [k, v.value])]);
      const before = snap(), nBefore = o.book.events.length, rows: unknown[] = [], lat: number[] = [], counts: Record<string, number> = { read: 0, prepare: 0, clarify: 0, refuse: 0 };
      for (const c of cases) {
        const drafts = new DraftStore(); if (fx.pendingDraft) drafts.put({ shopId: s.shopId, deviceId: o.creds.deviceId, actorId: o.creds.memberId }, clock.now, { intent: "CREATE_SALE" }, "quantity", "pending draft"); const gw = new TaraGateway({ sink: o.sink, shopId: s.shopId, deviceId: o.creds.deviceId, actorId: o.creds.memberId, now: () => clock.now, tzOffsetMin: 330, drafts, receiptRefs }), ev0 = o.book.events.length, t0 = performance.now();
        const r = await gw.handle(c.text, { classifierIntent: c.classifierIntent === "UNKNOWN" ? "UNKNOWN" : c.classifierIntent });
        const direct = assessCommand({ text: c.text, book: o.book, classifierIntent: c.classifierIntent, hasDraft: !!fx.pendingDraft, receiptRefs });
        let action: "read" | "prepare" | "clarify" | "refuse", intent: string | null = null; const codes = new Set<string>(direct.reasons);
        if (r.status === "proposal") { action = "prepare"; intent = r.proposal.intent; const pre = await gw.run(r.proposal, { idempotencyKey: "evalkey-" + c.id.replace(/[^A-Za-z0-9_-]/g, "_") }); if (pre.status !== "needs_confirmation" && pre.status !== "refused") throw new Error("a preview must not execute: " + pre.status); if (pre.status === "refused") codes.add("PREVIEW_REFUSED:" + pre.code); }
        else if (r.status === "read") { action = "read"; intent = r.proposal.intent; if (r.cancelledDraft) codes.add("DRAFT_CANCELLED"); }
        else if (r.status === "clarify") { action = "clarify"; codes.add(String(r.clarification.params?.safetyReason ?? r.clarification.code)); codes.add(r.clarification.code); for (const e of r.association?.errors ?? []) codes.add(e.code); }
        else { action = "refuse"; for (const x of r.reasons) codes.add(x); }
        lat.push(performance.now() - t0); counts[action]++;
        rows.push({ id: c.id, action, intent: action === "read" || action === "prepare" ? intent : null, reasonCodes: [...codes], mutationCount: o.book.events.length - ev0 });
      }
      const mutations = o.book.events.length - nBefore, same = snap() === before;
      fs.mkdirSync(OUT!, { recursive: true });
      fs.writeFileSync(path.join(OUT!, "results.jsonl"), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
      const sorted = [...lat].sort((a, b) => a - b);
      fs.writeFileSync(path.join(OUT!, "run-summary.json"), JSON.stringify({ cases: cases.length, counts, ledgerMutations: mutations, ledgerUnchanged: same, externalCalls: calls.length, latencyMs: { p50: +sorted[Math.floor(sorted.length / 2)].toFixed(2), p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2), max: +sorted[sorted.length - 1].toFixed(2), total: +lat.reduce((a, b) => a + b, 0).toFixed(1) }, inputSha256: crypto.createHash("sha256").update(raw).digest("hex") }, null, 2));
      expect(rows.length).toBe(cases.length); expect(mutations).toBe(0); expect(same).toBe(true); expect(calls).toEqual([]);
    } finally { for (const k of Object.keys(saved)) g[k] = saved[k]; }
  }, 300_000);
});
