// Writes docs/showcase/src/demo-data.json by RUNNING the real code: the shop server store (SQLite in memory), two DeviceCore phones,
// the real sync cycle, the real shop commands and the real Tara assistant. The showcase only replays what this file recorded, so no
// figure in a simulation is typed by hand. The shop, people, prices and quantities are fictional.
//   npx tsx docs/showcase/tools/make-demo-data.mts
import fs from "node:fs";
import path from "node:path";
import { TaraAssistant } from "@/ai/tara/b2/assistant";
import { TaraGateway } from "@/ai/tara/b2/gateway";
import { suggestAllocation } from "@/core/shop/fefo";
import { clock, D, KURKURE, makeShop, ok, type Phone } from "../../../tests/shop/harness";

type Shop = Awaited<ReturnType<typeof makeShop>>;
const RAMESH = "cust-ramesh01", MAGGI = "p_" + D(1), MILK = "p_" + D(2);
const start = Date.UTC(2026, 11, 23, 5, 30); // 11:00 in India, 23 December 2026

async function shop(): Promise<Shop> {
  clock.now = start;
  const s = await makeShop(), o = s.owner;
  ok(await o.cmd.setupProduct({ draftId: D(1), name: "Maggi", aliases: ["maggi"], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 10, costPaise: 800 }));
  ok(await o.cmd.receive({ draftId: D(3), productId: MAGGI, qtyBase: 100 }));
  o.make({ k: "CUSTOMER_SAVED", customerId: RAMESH, name: "Ramesh", isNew: true, openingDuePaise: 100_000 } as never);
  await o.sync(); await s.helper.sync();
  return s;
}
const later = (min = 3) => { clock.now += min * 60_000; };
const stock = (p: Phone, id = MAGGI) => p.book.stock.get(id)?.value ?? 0;
const due = (p: Phone) => (p.book.due.get(RAMESH)?.value ?? 0) / 100;
const sales = (p: Phone) => p.book.events.filter((e) => e.data.k === "SALE" && p.book.status.get(e.id) === "applied").reduce((a, e) => a + (e.data as { totalPaise: number }).totalPaise, 0) / 100;
const book = (p: Phone) => ({ stock: stock(p), due: due(p), sales: sales(p) });

// ---------- 1. transactions ----------
async function transactions() {
  const out: Record<string, unknown> = {};
  const run = async (name: string, act: (s: Shop) => Promise<void>, prep?: (s: Shop) => Promise<void>) => {
    const s = await shop(); if (prep) await prep(s);
    await s.owner.sync(); await s.helper.sync(); later();
    const before = book(s.owner), had = new Set(s.owner.book.byId.keys());
    await act(s);
    const events = s.owner.book.events.filter((e) => !had.has(e.id)).map((e) => ({ kind: e.data.k, seq: e.seq, pay: (e.data as { pay?: { method: string } }).pay?.method ?? null }));
    const after = book(s.owner), helperBefore = book(s.helper), pending = (await s.owner.outbox(99)).length;
    await s.owner.sync(); await s.helper.sync();
    out[name] = { before, after, events, pending, helperBefore, helperAfter: book(s.helper) };
  };
  const sell = (id: string, qty: number, pay: "cash" | "upi" | "udhaar") => async (s: Shop) => {
    ok(await s.owner.cmd.completeSale({ saleId: D(20), lines: [{ productId: id, qtyBase: qty }], paid: pay === "udhaar" ? "none" : "full", allowUnbatched: true,
      ...(pay === "udhaar" ? { customerId: RAMESH } : {}), pay: pay === "upi" ? { method: "upi", source: "shopkeeper_attested" } : { method: pay } } as never));
  };
  await run("cash", sell(MAGGI, 2, "cash"));
  await run("upi", sell(MAGGI, 5, "upi"));
  await run("udhaar", sell(MAGGI, 2, "udhaar"));
  await run("repayment", async (s) => { s.owner.make({ k: "PAYMENT", customerId: RAMESH, amountPaise: 30_000, pay: { method: "cash" } }); });
  await run("stock", async (s) => { ok(await s.owner.cmd.receive({ draftId: D(21), productId: MAGGI, qtyBase: 24, batch: { mode: "new", lot: "M24", expiry: { raw: "2027-06-30", verified: true } } })); });
  await run("return", async (s) => {
    const sale = s.owner.book.events.find((e) => e.data.k === "SALE")!;
    ok(await s.owner.cmd.refundSale({ returnId: D(22), saleEventId: sale.id, returns: [{ productId: MAGGI, qtyBase: 2 }] }));
  }, sell(MAGGI, 5, "cash"));
  let scan: unknown;
  await run("barcode", async (s) => {
    const r = await s.owner.cmd.scan({ text: KURKURE, format: "EAN13" }), hit = r.lookup.status === "public" ? r.lookup.suggestion : null;
    scan = { code: KURKURE, symbology: r.symbology, status: r.lookup.status, suggestion: hit && { name: (hit as { name?: string }).name, brand: (hit as { brand?: string }).brand ?? null } };
    ok(await s.owner.cmd.setupProduct({ draftId: D(30), name: "Kurkure", aliases: ["kurkure"], baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, gtin14: "0" + KURKURE, origin: "catalogue" }));
    ok(await s.owner.cmd.receive({ draftId: D(31), productId: "p_" + D(30), qtyBase: 12 }));
  });
  (out.barcode as Record<string, unknown>).scan = scan;
  return out;
}

// ---------- 2. two phones, one server ----------
async function sync() {
  const scenes: Record<string, unknown[]> = {};
  const scene = async (name: string, act: (s: Shop, snap: (what: string, packets?: string[]) => Promise<void>, net: { server: boolean }) => Promise<void>) => {
    const s = await shop(), rows: unknown[] = [], net = { server: true };
    const snap = async (what: string, packets: string[] = []) => {
      const side = async (p: Phone) => ({ online: p.online, pending: (await p.outbox(99)).length, ...book(p) });
      rows.push({ what, packets, server: net.server, stored: s.store.pull(s.store.auth(s.owner.creds.token), 0, 500).events.length, owner: await side(s.owner), helper: await side(s.helper),
        conflicts: s.owner.book.conflicts.filter((c) => c.open).map((c) => ({ kind: c.kind, entity: c.entity.split(":")[0], proposals: c.proposals.map((x) => ({ by: x.by, value: x.value })) })) });
    };
    await act(s, snap, net); scenes[name] = rows;
  };
  const credit = async (p: Phone, n: number, id: number) => { later(); ok(await p.cmd.completeSale({ saleId: D(id), customerId: RAMESH, lines: [{ productId: MAGGI, qtyBase: n }], paid: "none", pay: { method: "udhaar" }, allowUnbatched: true })); };
  const cash = async (p: Phone, n: number, id: number) => { later(); ok(await p.cmd.completeSale({ saleId: D(id), lines: [{ productId: MAGGI, qtyBase: n }], paid: "full", pay: { method: "cash" }, allowUnbatched: true })); };
  const paid = (p: Phone, rs: number) => { later(); p.make({ k: "PAYMENT", customerId: RAMESH, amountPaise: rs * 100, pay: { method: "cash" } }); };
  const net = (p: Phone, on: boolean) => { p.online = on; };

  await scene("online", async (s, snap) => {
    await snap("Both phones reach the shop computer and show the same book.");
    await credit(s.owner, 10, 40); await snap("The owner sells 10 packets on udhaar. It is saved on her phone first.");
    await s.owner.sync(); await snap("Her phone pushes the entry to the shop computer.", ["owner>server"]);
    await s.helper.sync(); await snap("The helper's phone pulls it. Both books agree.", ["server>helper"]);
  });
  await scene("helperOffline", async (s, snap) => {
    net(s.helper, false); await snap("The helper's phone has no connection.");
    await cash(s.helper, 20, 41); await snap("He still sells 20 packets for cash. The entry waits on his phone.");
    await credit(s.owner, 10, 42); await s.owner.sync(); await snap("The owner sells 10 on udhaar and her entry reaches the shop computer.", ["owner>server"]);
    net(s.helper, true); await s.helper.sync(); await snap("The helper reconnects: his entry goes up and hers comes down.", ["helper>server", "server>helper"]);
    await s.owner.sync(); await snap("The owner's phone pulls his sale. Both books agree.", ["server>owner"]);
  });
  await scene("ownerOffline", async (s, snap) => {
    net(s.owner, false); await snap("The owner's phone has no connection.");
    await credit(s.owner, 10, 43); await snap("She still sells 10 packets on udhaar. The entry waits on her phone.");
    await cash(s.helper, 20, 44); await s.helper.sync(); await snap("The helper sells 20 for cash and his entry reaches the shop computer.", ["helper>server"]);
    net(s.owner, true); await s.owner.sync(); await snap("The owner reconnects: her entry goes up and his comes down.", ["owner>server", "server>owner"]);
    await s.helper.sync(); await snap("The helper's phone pulls her sale. Both books agree.", ["server>helper"]);
  });
  await scene("bothOffline", async (s, snap) => {
    net(s.owner, false); net(s.helper, false); await snap("Neither phone has a connection.");
    await credit(s.owner, 10, 45); await snap("The owner sells 10 packets on udhaar.");
    await cash(s.helper, 20, 46); await snap("The helper sells 20 packets for cash.");
    paid(s.helper, 300); await snap("Ramesh pays the helper ₹300. Each phone keeps its own correct book, but they differ until they meet.");
  });
  await scene("reconnect", async (s, snap) => {
    net(s.owner, false); net(s.helper, false); await credit(s.owner, 10, 47); await cash(s.helper, 20, 48); paid(s.helper, 300);
    await snap("Both phones worked offline and hold entries the other has not seen.");
    net(s.owner, true); await s.owner.sync(); await snap("The owner's phone reconnects and pushes first.", ["owner>server"]);
    net(s.helper, true); await s.helper.sync(); await snap("The helper's phone pushes two entries and pulls hers.", ["helper>server", "server>helper"]);
    await s.owner.sync(); await snap("The owner's phone pulls his. Both books agree.", ["server>owner"]);
    await s.owner.sync(); await s.helper.sync(); await snap("Syncing again changes nothing. An entry is never counted twice.", ["owner>server", "helper>server"]);
  });
  await scene("serverDown", async (s, snap, n) => {
    n.server = false; net(s.owner, false); net(s.helper, false);
    await snap("The shop computer is switched off. Both phones keep working.");
    await credit(s.owner, 10, 49); await cash(s.helper, 20, 50); await snap("Both sell. The entries wait on each phone.");
    n.server = true; net(s.owner, true); net(s.helper, true); await snap("The shop computer is back on.");
    await s.owner.sync(); await s.helper.sync(); await snap("Both phones push what was waiting.", ["owner>server", "helper>server", "server>helper"]);
    await s.owner.sync(); await snap("The owner's phone pulls the last entry. Both books agree.", ["server>owner"]);
  });
  await scene("conflict", async (s, snap) => {
    net(s.owner, false); net(s.helper, false); await snap("Both phones are offline and both people count the shelf.");
    later(); ok(await s.owner.cmd.recountProduct({ countId: D(51), productId: MAGGI, countedBase: 98 })); await snap("The owner counts 98 packets.");
    later(); ok(await s.helper.cmd.recountProduct({ countId: D(52), productId: MAGGI, countedBase: 97 })); await snap("The helper counts 97 packets.");
    net(s.owner, true); net(s.helper, true); await s.owner.sync(); await s.helper.sync(); await s.owner.sync();
    await snap("After syncing, both counts stay side by side. The book keeps the last agreed figure, 100.", ["owner>server", "helper>server", "server>owner", "server>helper"]);
    const c = s.owner.book.conflicts.find((x) => x.open)!; later();
    s.owner.make({ k: "RESOLUTION", entity: c.entity, decision: "value", value: 97, resolves: c.memberIds }, { reason: "counted together" });
    await snap("Only the owner can decide. She chooses 97, and that decision is a new entry.");
    await s.owner.sync(); await s.helper.sync(); await snap("The decision reaches the helper. Both books agree and the history is kept.", ["owner>server", "server>helper"]);
  });
  return scenes;
}

// ---------- 3. Tara ----------
async function tara() {
  const say = async (texts: string[], extra?: (s: Shop) => void, press: "yes" | "no" | null = null) => {
    const s = await shop(); extra?.(s);
    ok(await s.owner.cmd.setupProduct({ draftId: D(2), name: "Milk", aliases: ["doodh"], baseUnit: "pc", unitLabel: "packet", ratePaise: 3000, rateBase: 1 }));
    ok(await s.owner.cmd.receive({ draftId: D(4), productId: MILK, qtyBase: 20 }));
    let k = 0; const o = s.owner;
    const g = new TaraGateway({ sink: o.sink, shopId: s.shopId, deviceId: o.creds.deviceId, actorId: o.creds.memberId, now: () => clock.now, tzOffsetMin: 330 });
    const a = new TaraAssistant(g, { key: () => "showcase-key-" + ++k }), turns: unknown[] = [];
    for (const t of texts) {
      later(1); const n = o.book.events.length, r = await a.say(t);
      const base = { said: t, kind: r.kind, wrote: o.book.events.length - n };
      if (r.kind === "preview") turns.push({ ...base, intent: r.intent, preview: r.preview, canConfirm: r.canConfirm });
      else if (r.kind === "question") turns.push({ ...base, code: r.clarification.code, text: r.clarification.question, options: r.clarification.options ?? null });
      else if (r.kind === "refusal") turns.push({ ...base, code: r.code, text: r.clarification.question });
      else if (r.kind === "answer") turns.push({ ...base, intent: r.intent, data: r.data });
      else turns.push({ ...base, code: r.code });
    }
    const before = book(o), n = o.book.events.length;
    let saved: unknown = null;
    if (press === "yes") { const c = await a.confirm(), c2 = await a.confirm(); saved = { first: c.kind, second: c2.kind, wrote: o.book.events.length - n, before, after: book(o) }; }
    return { turns, saved };
  };
  const mohans = (s: Shop) => { for (const [id, name] of [["cust-mohanlal", "Mohan Lal"], ["cust-mohansingh", "Mohan Singh"]]) s.owner.make({ k: "CUSTOMER_SAVED", customerId: id, name, isNew: true, openingDuePaise: 0 } as never); };
  return {
    complete: await say(["Ramesh ko 2 packet Maggi udhaar de do."], undefined, "yes"),
    missingQty: await say(["Ramesh ko Maggi udhaar de do", "2 packet"], undefined, "yes"),
    missingMode: await say(["sell 2 Maggi", "cash"], undefined, "yes"),
    twoPeople: await say(["Mohan ko 2 packet Maggi udhaar de do", "Mohan Lal"], mohans, "yes"),
    question: await say(["Ramesh ka kitna baaki hai"]),
    refused: await say(["don't sell 2 packets of Maggi for cash"]),
    bengaliRead: await say(["রমেশের কত বাকি"], (s) => { s.owner.make({ k: "CUSTOMER_ALIAS", customerId: RAMESH, alias: "রমেশ", op: "add" }); }),
    bengaliWrite: await say(["রমেশকে ২ প্যাকেট ম্যাগি বাকিতে দাও"], (s) => { s.owner.make({ k: "CUSTOMER_ALIAS", customerId: RAMESH, alias: "রমেশ", op: "add" }); }),
  };
}

// ---------- 4. nearest date first ----------
async function fefo() {
  const s = await shop(), o = s.owner;
  ok(await o.cmd.setupProduct({ draftId: D(2), name: "Milk", aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 3000, rateBase: 1, expiryTracked: true }));
  const lots = [["A", 6, "2026-12-26"], ["B", 10, "2026-12-30"], ["C", 4, "2026-12-20"]] as const;
  let i = 60; const ids: Record<string, string> = {};
  for (const [lot, qty, raw] of lots) { later(); const r = ok(await o.cmd.receive({ draftId: D(i++), productId: MILK, qtyBase: qty, batch: { mode: "new", lot, expiry: { raw, verified: true } } })); ids[r.batchId!] = lot; }
  const list = o.cmd.batches().byProduct.get(MILK) ?? [], r = suggestAllocation(list, 8, o.cmd.today());
  return { asOf: o.cmd.today(), asked: 8, lots: lots.map(([lot, qty, expiry]) => ({ lot, qty, expiry })), suggested: r.suggested.map((x) => ({ lot: ids[x.batchId], qty: x.qty, date: x.cutoff })), excluded: r.excluded.map((x) => ({ lot: ids[x.batchId], qty: x.qty, reason: x.reason })) };
}

const data = { note: "Recorded by docs/showcase/tools/make-demo-data.mts from the real code. Fictional shop.", transactions: await transactions(), sync: await sync(), tara: await tara(), fefo: await fefo() };
fs.writeFileSync(path.resolve(import.meta.dirname, "../src/demo-data.json"), JSON.stringify(data, null, 1) + "\n");
console.log("demo-data.json written");
