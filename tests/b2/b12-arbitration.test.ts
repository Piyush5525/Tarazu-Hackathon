// B1.2: intent arbitration, aliases, cancellation, receipts, reminders, permissions, zero-mutation previews, incremental index.
// All sentences are independently authored development cases (not the consumed V4.1 holdout) and are SYNTHETIC.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { arbitrateRead, isPureCancel, specificReads, supportedReads } from "@/ai/tara/arbiter";
import { findEntities, indexStats, productIndex, resetProductIndexCache } from "@/ai/tara/b2/entities";
import { assessCommand } from "@/ai/tara/safety";
import { tokenize, pad } from "@/ai/tara/tok";
import { project } from "@/core/ledger/project";
import { D } from "../shop/harness";
import { count, devShop, gateway, withDraft } from "./dev-shop";

const H = (t: string) => pad(tokenize(t));

describe("arbiter: the text supports, the classifier proposes, nobody is silently replaced", () => {
  it("collects every supported reading, not the first", () => { expect(supportedReads(H("show profit on sales and stock"))).toEqual(expect.arrayContaining(["GET_PROFIT", "GET_SALES", "GET_STOCK"])); });
  it("a more specific reading dominates a generic one only inside the TEXT set", () => { expect(specificReads(supportedReads(H("kitna munafa hua bikri mein")))).toEqual(["GET_PROFIT"]); expect(specificReads(supportedReads(H("which items are expiring in stock")))).toEqual(["GET_EXPIRY"]); });
  it("agree: the classifier's reading is supported", () => { expect(arbitrateRead(H("what is the profit today"), "GET_PROFIT")).toMatchObject({ status: "agree", intent: "GET_PROFIT" }); });
  it("conflict: a different reading is NOT substituted; the person is asked", () => { for (const c of ["GET_SALES", "GET_STOCK", "GET_BALANCE"]) expect(arbitrateRead(H("what is the profit today"), c)).toMatchObject({ status: "conflict", intent: null }); });
  it("text_only: no classifier, one specific reading", () => { expect(arbitrateRead(H("pending sync kitna hai"))).toMatchObject({ status: "text_only", intent: "GET_SYNC" }); });
  it("ambiguous: no classifier and two unrelated readings", () => { expect(arbitrateRead(H("stock and sales"))).toMatchObject({ status: "ambiguous", intent: null }); });
  it("abstain: UNKNOWN is never accepted from text", () => { expect(arbitrateRead(H("what is the profit today"), "UNKNOWN")).toMatchObject({ status: "abstain", intent: null }); });
  it("classifier_only: a read cue with none of the vocabulary keeps the classifier's read (a read is harmless)", () => { expect(arbitrateRead(H("show me the thing"), "GET_SALES")).toMatchObject({ status: "classifier_only", intent: "GET_SALES" }); });
  it("a write proposal on an enquiry never makes a write; the text decides the read", () => { expect(arbitrateRead(H("how much stock is left"), "ADD_STOCK")).toMatchObject({ status: "text_only", intent: "GET_STOCK" }); });
  it("property: arbitration is deterministic and never returns a write intent", () => {
    const words = ["stock", "sales", "profit", "baaki", "expiry", "sync", "price", "reminder", "help", "kitna", "show", "aaj", "the", "of", "मुनाफा", "बिक्री"], cls = [undefined, "UNKNOWN", "GET_STOCK", "GET_SALES", "ADD_STOCK", "CREATE_SALE", "RECORD_PAYMENT", "GET_PROFIT"];
    fc.assert(fc.property(fc.array(fc.constantFrom(...words), { minLength: 1, maxLength: 7 }), fc.constantFrom(...cls), (w, c) => { const a = arbitrateRead(H(w.join(" ")), c), b = arbitrateRead(H(w.join(" ")), c); expect(a).toEqual(b); expect(a.intent === null || /^(GET_|LOOKUP|SEND_REMINDER|HELP)/.test(a.intent)).toBe(true); }), { numRuns: 1000 });
  });
});

describe("pairs that must stay apart (independently authored contrast cases; sentence + classifier proposal)", () => {
  const pairs: [string, string | undefined, string][] = [
    ["how many packets of maggi are left", undefined, "GET_STOCK"], ["received 12 packets of maggi, add to stock", "ADD_STOCK", "ADD_STOCK"],
    ["what is in stock", "GET_STOCK", "GET_STOCK"], ["how much did we sell today", "GET_SALES", "GET_SALES"],
    ["what profit did we make this week", "GET_PROFIT", "GET_PROFIT"], ["what were the sales this week", "GET_SALES", "GET_SALES"],
    ["how much does Meera owe", "GET_BALANCE", "GET_BALANCE"], ["what did Meera buy", undefined, "READ_ANY"],
    ["what should I order again", "GET_REORDER", "GET_REORDER"], ["which things are expiring soon", "GET_EXPIRY", "GET_EXPIRY"],
    ["which product sells the most", "GET_PRODUCT_PERFORMANCE", "GET_PRODUCT_PERFORMANCE"], ["is my phone synced", "GET_SYNC", "GET_SYNC"], ["what is the price of sugar", "LOOKUP_PRODUCT", "LOOKUP_PRODUCT"],
    ["what can you do", "HELP", "HELP"],
  ];
  it.each(pairs)("%s [%s]", async (text, ci, want) => {
    const s = await devShop(), g = gateway(s), n = count(s.owner), r = await g.handle(text, { classifierIntent: ci });
    if (want === "READ_ANY") expect(r.status === "read" || r.status === "clarify").toBe(true);
    else if (want === "ADD_STOCK") { expect(r.status).toBe("proposal"); if (r.status === "proposal") expect(r.proposal.intent).toBe("ADD_STOCK"); }
    else { expect(r.status, JSON.stringify(r).slice(0, 200)).toBe("read"); if (r.status === "read") expect(r.proposal.intent).toBe(want); }
    expect(count(s.owner)).toBe(n);
  });
  it("a classifier that proposes the wrong read is asked about, not overridden", async () => {
    const s = await devShop(), g = gateway(s);
    for (const [t, ci] of [["what profit did we make this week", "GET_SALES"], ["what is in stock", "GET_PROFIT"], ["which things are expiring soon", "GET_STOCK"]] as const) { const r = await g.handle(t, { classifierIntent: ci }); expect(r.status, t).toBe("clarify"); }
  });
  it("credit vs cash sale, repayment vs sale", async () => {
    const s = await devShop(), g = gateway(s), intent = async (t: string, ci?: string) => { const r = await g.handle(t, { classifierIntent: ci }); return r.status === "proposal" ? r.proposal.intent : r.status; };
    expect(await intent("Aarav ko 2 kilo rice udhaar do", "CREDIT_SALE")).toBe("CREDIT_SALE"); expect(await intent("2 kilo rice cash becho", "CREATE_SALE")).toBe("CREATE_SALE");
    expect(await intent("Aarav ne 100 rupaye cash diye", "RECORD_PAYMENT")).toBe("RECORD_PAYMENT"); expect(await intent("Aarav ne 100 rupaye cash diye", "CREATE_SALE")).not.toBe("proposal");
    expect(await intent("Aarav ko 2 kilo rice udhaar do", "CREATE_SALE")).not.toBe("proposal");
  });
});

describe("multi-intent, negation, unknown", () => {
  it("two independent operations in one sentence are asked about", async () => {
    const s = await devShop(), g = gateway(s);
    for (const t of ["show stock and show sales", "sell 2 kilo rice cash and add 5 kilo sugar stock", "Aarav ka baaki batao aur reminder bhejo", "stock kitna hai, profit kitna hai, expiry kya hai"]) { const r = await g.handle(t); expect(r.status, t).toBe("clarify"); }
  });
  it("negated requests are refused and an UNKNOWN proposal never becomes a write or a read of the wrong kind", async () => {
    const s = await devShop(), g = gateway(s), n = count(s.owner);
    for (const t of ["don't sell 2 kilo rice cash", "Aarav ko udhaar mat do", "never add stock"]) expect((await g.handle(t, { classifierIntent: "CREATE_SALE" })).status, t).toBe("refused");
    for (const t of ["Aarav ne 100 rupaye cash diye", "sell 2 kilo rice cash", "what is in stock"]) expect((await g.handle(t, { classifierIntent: "UNKNOWN" })).status, t === "what is in stock" ? "abstain" : "no write").not.toBe("proposal");
    expect((await g.handle("what is in stock", { classifierIntent: "UNKNOWN" })).status).toBe("clarify"); expect(count(s.owner)).toBe(n);
  });
  it("an enquiry never becomes a transaction whatever the classifier says", async () => {
    const s = await devShop(), g = gateway(s);
    for (const ci of ["CREATE_SALE", "CREDIT_SALE", "RECORD_PAYMENT", "ADD_STOCK", "RETURN_SALE"]) for (const t of ["how much does Meera owe", "what is the stock of rice", "what were the sales today"]) { const r = await g.handle(t, { classifierIntent: ci }); expect(r.status === "proposal", `${t} / ${ci}`).toBe(false); }
  });
});

describe("customer aliases (owner verified, exact only)", () => {
  it("a Hindi alias resolves exactly; the plain Devanagari name without an alias is only a candidate", async () => {
    const s = await devShop(), g = gateway(s);
    const r = await g.handle("आरव का बाकी बताओ"); expect(r.status).toBe("read"); if (r.status === "read") expect(r.proposal.slots.customerId).toBe("cust-aarav");
    const m = await g.handle("मीरा ने 100 रुपये नकद दिए"); expect(m.status).toBe("proposal"); if (m.status === "proposal") expect(m.proposal.slots.customerId).toBe("cust-meera");
    const f = findEntities("Aarav ne paise diye", s.owner.book).customers[0]; expect(f.chosen?.via).toBe("full_name");
    expect(findEntities("meera ji ka hisab", s.owner.book).customers[0]).toMatchObject({ resolution: "exact", chosen: { customerId: "cust-meera", via: "alias" } });
  });
  it("an alias shared by two customers is always a question", async () => {
    const s = await devShop(), g = gateway(s), f = findEntities("देव ने पैसे दिए", s.owner.book).customers[0]; expect(f.resolution).toBe("ambiguous"); expect(f.chosen).toBeUndefined();
    const r = await g.handle("देव ने 100 रुपये नकद दिए"); expect(r.status).toBe("clarify"); if (r.status === "clarify") expect(r.clarification.options?.map((o) => o.id).sort()).toEqual(["cust-dev", "cust-devi"]);
  });
  it("Ram is never Rama and a similar name is never the same customer", async () => {
    const s = await devShop(), b = s.owner.book;
    expect(findEntities("Ram ne diye", b).customers[0].chosen?.customerId).toBe("cust-ram"); expect(findEntities("Rama ne diye", b).customers[0].chosen?.customerId).toBe("cust-rama");
    expect(findEntities("Ramaa ne diye", b).customers.every((c) => !c.chosen)).toBe(true); expect(findEntities("Rahul ne diye", b).customers.every((c) => !c.chosen)).toBe(true);
  });
  it("only the owner creates or removes an alias; a helper's attempt is refused locally and by the server", async () => {
    const s = await devShop();
    expect(await s.helper.cmd.setCustomerAlias({ opId: D(90), customerId: "cust-ram", alias: "ramu" })).toMatchObject({ ok: false, problem: "owner_only" });
    s.helper.make({ k: "CUSTOMER_ALIAS", customerId: "cust-ram", alias: "ramu", op: "add" } as never); await s.helper.sync();
    expect(s.store.pull(s.store.auth(s.owner.creds.token), 0, 1000).events.some((i) => i.ev.data.k === "CUSTOMER_ALIAS" && (i.ev.data as { alias: string }).alias === "ramu")).toBe(false);
  });
  it("aliases sync to the helper, survive a restart, can be removed, and old customers without aliases still work", async () => {
    const s = await devShop(); await s.owner.sync(); await s.helper.sync();
    expect(s.helper.book.customers.get("cust-meera")?.aliases).toEqual(expect.arrayContaining(["मीरा", "meera ji"])); expect(s.owner.restart().book.customers.get("cust-aarav")?.aliases).toEqual(["आरव"]);
    expect(findEntities("Rahul Sharma ne diye", s.owner.book).customers[0].chosen?.customerId).toBe("cust-rs");
    ok1(await s.owner.cmd.setCustomerAlias({ opId: D(91), customerId: "cust-meera", alias: "meera ji", remove: true })); expect(s.owner.book.customers.get("cust-meera")?.aliases).toEqual(["मीरा"]);
  });
  it("invalid aliases are rejected and a collision is reported, not hidden", async () => {
    const s = await devShop();
    expect(await s.owner.cmd.setCustomerAlias({ opId: D(92), customerId: "cust-ram", alias: "123" })).toMatchObject({ ok: false, problem: "alias_invalid" });
    expect(await s.owner.cmd.setCustomerAlias({ opId: D(93), customerId: "nobody-here", alias: "abc" })).toMatchObject({ ok: false, problem: "alias_unknown_customer" });
    const c = await s.owner.cmd.setCustomerAlias({ opId: D(94), customerId: "cust-aarav", alias: "Dev" }); expect(c).toMatchObject({ ok: true, collidesWith: ["cust-dev"] });
  });
  it("the same operation id gives the same single event (idempotent)", async () => {
    const s = await devShop(), n = count(s.owner); ok1(await s.owner.cmd.setCustomerAlias({ opId: D(95), customerId: "cust-ram", alias: "ramu" })); const m = count(s.owner); ok1(await s.owner.cmd.setCustomerAlias({ opId: D(95), customerId: "cust-ram", alias: "ramu" }).catch(() => ({ ok: true }))); expect(m - n).toBe(1);
  });
});
const ok1 = (r: unknown) => { if (!(r as { ok: boolean }).ok) throw new Error(JSON.stringify(r)); };

describe("cancellation belongs to an unfinished draft only", () => {
  it("with a pending draft a pure cancel phrase drops the draft and touches no ledger", async () => {
    for (const t of ["cancel it", "discard this draft", "rehne do", "रद्द करो", "chhod do", "no, cancel"]) { const s = await devShop(), drafts = withDraft(s), g = gateway(s, s.owner, { drafts }), n = count(s.owner); const r = await g.handle(t, { classifierIntent: "CANCEL" }); expect(r.status, t).toBe("read"); if (r.status === "read") { expect(r.proposal.intent).toBe("CANCEL"); expect(r.cancelledDraft).toBe(true); } expect(count(s.owner)).toBe(n); expect(drafts.size()).toBe(0); }
  });
  it("without a draft it is not a cancellation of anything", async () => {
    const s = await devShop(), g = gateway(s), n = count(s.owner);
    for (const t of ["discard this draft", "cancel it please"]) { const r = await g.handle(t, { classifierIntent: "CANCEL" }); expect(r.status === "read", t).toBe(false); }
    expect(count(s.owner)).toBe(n);
  });
  it("never deletes a committed transaction, even with a draft open", async () => {
    const s = await devShop(), drafts = withDraft(s), g = gateway(s, s.owner, { drafts }), n = count(s.owner);
    for (const t of ["cancel the last sale", "undo the sale to Aarav", "delete bill DEV-1", "cancel yesterday's udhaar for Meera"]) { const r = await g.handle(t, { classifierIntent: "CANCEL" }); expect(r.status === "read" && (r as { cancelledDraft?: boolean }).cancelledDraft, t).toBeFalsy(); }
    expect(count(s.owner)).toBe(n); expect(isPureCancel(tokenize("cancel the last sale"))).toBe(false);
  });
  it("a draft that belongs to another person is not cancelled by this one", async () => {
    const s = await devShop(), drafts = withDraft(s, s.owner), g = gateway(s, s.helper, { drafts }); const r = await g.handle("cancel it", { classifierIntent: "CANCEL" }); expect(r.status === "read" && r.cancelledDraft).toBeFalsy(); expect(drafts.size()).toBe(1);
  });
});

describe("receipt references", () => {
  it("a known reference prepares a return of that exact sale; an unknown one asks and writes nothing", async () => {
    const s = await devShop(), g = gateway(s), n = count(s.owner);
    const r = await g.handle("return 1 packet maggi from receipt DEV-1 cash", { classifierIntent: "RETURN_SALE" }); expect(r.status, JSON.stringify(r).slice(0, 300)).toBe("proposal"); if (r.status === "proposal") { expect(r.proposal.intent).toBe("RETURN_SALE"); expect(r.proposal.slots.saleEventId).toBe(s.receiptRefs["DEV-1"]); }
    const u = await g.handle("return 1 packet maggi from receipt DEV-99", { classifierIntent: "RETURN_SALE" }); expect(u.status).toBe("clarify");
    const d = await g.handle("return 1 packet maggi", { classifierIntent: "RETURN_SALE" }); expect(d.status).toBe("clarify"); expect(count(s.owner)).toBe(n);
  });
});

describe("reminders are drafts; nothing is dispatched", () => {
  it("send / bhejo a reminder is a DRAFT read, flagged, with zero ledger events and no network", async () => {
    const g0 = globalThis as Record<string, unknown>, saved = g0.fetch; let used = false; g0.fetch = () => { used = true; throw new Error("network"); };
    try {
      const s = await devShop(), g = gateway(s), n = count(s.owner);
      for (const t of ["send a reminder to Meera on whatsapp", "Meera ko reminder bhejo", "मीरा को याद दिलाओ"]) { const r = await g.handle(t, { classifierIntent: "SEND_REMINDER" }); expect(r.status, t).toBe("read"); if (r.status === "read") { expect(r.proposal.intent).toBe("SEND_REMINDER"); const run = await g.run(r.proposal); expect(["ok", "refused"]).toContain(run.status); } }
      const v = assessCommand({ text: "send a reminder to Meera on whatsapp", book: s.owner.book, classifierIntent: "SEND_REMINDER" }); expect(v.reasons).toEqual(expect.arrayContaining(["REMINDER_DRAFT_ONLY", "DISPATCH_NOT_PERFORMED"]));
      expect(count(s.owner)).toBe(n); expect(used).toBe(false);
    } finally { g0.fetch = saved; }
  });
});

describe("payment status and modes stay exactly cash / UPI / udhaar", () => {
  it("a promise, a link or a QR is not payment; an uncertain status is asked", async () => {
    const s = await devShop(), g = gateway(s);
    for (const t of ["Aarav kal 500 rupaye dega", "Aarav ko UPI link bhej diya 500 rupaye", "Aarav ne 500 rupaye diye", "sell 1 kilo rice to Aarav paid"]) { const r = await g.handle(t); expect(r.status, t).not.toBe("proposal"); }
    for (const t of ["Aarav ne 500 rupaye cash diye", "Aarav ne 500 rupaye UPI se bheje, aa gaye"]) { const r = await g.handle(t); expect(r.status, t).toBe("proposal"); }
  });
  it("a repayment of old udhaar is not a sale", async () => {
    const s = await devShop(), g = gateway(s), r = await g.handle("Aarav ne purana udhaar 200 rupaye cash diya"); expect(r.status).toBe("proposal"); if (r.status === "proposal") expect(r.proposal.intent).toBe("RECORD_PAYMENT");
  });
});

describe("zero ledger mutation during preview, and helper limits", () => {
  it("previewing every kind of proposal leaves the event log untouched; confirming is the only write", async () => {
    const s = await devShop(), g = gateway(s), n = count(s.owner);
    const texts = ["sell 2 kilo rice cash", "Aarav ko 1 kilo sugar udhaar do", "Aarav ne 100 rupaye cash diye", "received 10 packets maggi add stock", "return 1 packet maggi from receipt DEV-1 cash"];
    for (const t of texts) { const r = await g.handle(t); if (r.status === "proposal") { const pre = await g.run(r.proposal, { idempotencyKey: "key-prev-" + t.length + "xx" }); expect(pre.status).toBe("needs_confirmation"); } }
    expect(count(s.owner)).toBe(n);
  });
  it("a repeated transaction under one key is done once", async () => {
    const s = await devShop(), g = gateway(s), r = await g.handle("sell 1 kilo rice cash"); if (r.status !== "proposal") throw new Error("x");
    const pre = await g.run(r.proposal, { idempotencyKey: "key-rep-0001" }); if (pre.status !== "needs_confirmation") throw new Error("x"); const c = { idempotencyKey: "key-rep-0001", confirmation: { previewHash: pre.previewHash } };
    expect((await g.run(r.proposal, c)).status).toBe("done"); const n = count(s.owner); expect((await g.run(r.proposal, c)).status).toBe("already_done"); expect(count(s.owner)).toBe(n);
  });
  it("a helper cannot reach owner-only operations through the gateway", async () => {
    const s = await devShop(), g = gateway(s, s.helper);
    for (const t of ["show profit this week", "helpers can refund cash up to 5000 rupees"]) { const r = await g.handle(t, { classifierIntent: t.startsWith("show") ? "GET_PROFIT" : undefined }); if (r.status === "read") { const run = await g.run(r.proposal); expect(run.status).toBe("refused"); } else expect(r.status).not.toBe("proposal"); }
  });
});

describe("index maintenance", () => {
  const mkBook = (n: number, tweak = 0) => { const b = project([]); for (let i = 0; i < n; i++) { const id = "p_" + i.toString(36).padStart(6, "0"); b.products.set(id, { productId: id, name: `item${i} ${i % 7 === 0 && tweak ? "changed" : "plain"}`, aliases: [`al${i}`], baseUnit: "pc", unitLabel: "packet", ratePaise: 1, rateBase: 1, lowStockBase: 0, savedBy: "x" } as never); } return b; };
  const shape = (i: ReturnType<typeof productIndex>) => JSON.stringify([[...i.phrase].sort(), [...i.tokenToProducts].map(([k, v]) => [k, [...v].sort()]).sort(), [...i.skToProducts].map(([k, v]) => [k, [...v].sort()]).sort(), [...i.info].sort()]);
  it("an incremental update equals a full rebuild", () => {
    resetProductIndexCache(); const a = mkBook(300); productIndex(a); const b = mkBook(300, 1); const inc = productIndex(b); expect(indexStats.incremental).toBe(1);
    const inc2 = shape(inc); resetProductIndexCache(); expect(shape(productIndex(mkBook(300, 1)))).toBe(inc2); expect(indexStats.full).toBe(1);
  });
  it("adding and removing one product is applied by diff", () => {
    resetProductIndexCache(); const a = mkBook(200); productIndex(a); const b = mkBook(200); b.products.delete("p_000003"); b.products.set("p_zzzzzz", { ...b.products.get("p_000004")!, productId: "p_zzzzzz", name: "newly added thing" }); const inc = shape(productIndex(b)); expect(indexStats.incremental).toBe(1);
    resetProductIndexCache(); const c = mkBook(200); c.products.delete("p_000003"); c.products.set("p_zzzzzz", { ...c.products.get("p_000004")!, productId: "p_zzzzzz", name: "newly added thing" }); expect(shape(productIndex(c))).toBe(inc);
  });
  it("a sale (fast projection path) keeps the very same index object", async () => {
    const s = await devShop(); resetProductIndexCache(); const before = productIndex(s.owner.book); ok1(await s.owner.cmd.completeSale({ saleId: D(99), paid: "full", lines: [{ productId: s.ids["Rice"], qtyBase: 1000 }], pay: { method: "cash" }, allowUnbatched: true } as never)); expect(productIndex(s.owner.book)).toBe(before); expect(indexStats.full).toBe(1);
  });
});
