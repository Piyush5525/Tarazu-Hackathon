// Customer editing: validation, permissions, money never moving, field-by-field sync and conflicts, the shop computer's checks, and Tara's
// stale previews. Fictional shop data only.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { buildCustomerEdit, normalizePhone, refProblem, possibleDuplicates } from "@/core/ledger/customer";
import { fingerprint, project, summarize } from "@/core/ledger/project";
import { allowed, parseEv, viewFor } from "@/core/ledger/schema";
import { describe as say } from "@/core/ledger/describe";
import { auditAccounts } from "@/core/shop/accounting";
import { TaraCommands } from "@/core/shop/tara-commands";
import type { Ev, EventData } from "@/core/ledger/types";
import { ident, maggi, sale } from "../helpers";
import { clock, makeShop } from "./harness";

const C = "cust-raju-0001";
const owner = () => new DeviceCore(ident("owner-ph", "owner", "Meena"), () => 1_000);
const helperPh = () => new DeviceCore(ident("helper-ph", "helper", "Raju H"), () => 2_000);
const sync = (a: DeviceCore, b: DeviceCore) => { const x = [...a.events.values()], y = [...b.events.values()]; b.ingest(x); a.ingest(y); };
const edit = (d: DeviceCore, input: Record<string, unknown>, choose: string[] = []) => {
  const r = buildCustomerEdit(d.book, { role: d.ident.role }, C, input, choose as never);
  if (!r.ok) throw new Error("edit refused: " + JSON.stringify(r));
  return d.create(r.data);
};
/** a customer with a real money history: opening ₹1,000, udhaar sale ₹2,000, repayment ₹500, a cancelled udhaar sale and a credit */
function shopWithHistory() {
  const o = owner();
  o.create({ k: "PRODUCT_SAVED", ...maggi });
  o.create({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 300 });
  o.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", phone: "9876543210", isNew: true, openingDuePaise: 100_000 });
  o.create(sale("prod-maggi", 200, 0, C));                      // ₹2,000 on udhaar
  o.create({ k: "PAYMENT", customerId: C, amountPaise: 50_000, pay: { method: "cash" } });
  const wrong = o.create(sale("prod-maggi", 10, 0, C));          // ₹100 on udhaar, then cancelled (stock and udhaar come back)
  o.create({ k: "REVERSAL", targetId: wrong.id });
  o.create({ k: "CREDIT_GIVEN", customerId: C, amountPaise: 2_500, note: "tea" });
  return o;
}
/** every money and stock figure the book can show, as one comparable value */
const money = (d: DeviceCore) => {
  const b = d.book, s = summarize(b);
  return { due: b.due.get(C), stock: b.stock.get("prod-maggi"), s: { ...s, lowStock: [...s.lowStock] }, effects: [...b.effects].filter(([id]) => b.byId.get(id)!.data.k !== "CUSTOMER_EDIT"), status: [...b.status].filter(([id]) => b.byId.get(id)!.data.k !== "CUSTOMER_EDIT"), reversed: [...b.reversedBy], audit: auditAccounts(b).issues, conflicts: b.conflicts.map((c) => c.id) };
};

describe("customer edit: rules", () => {
  it("changes only what differs, cleaned; keeps the rest; a no-op writes nothing", () => {
    const o = shopWithHistory();
    const r = buildCustomerEdit(o.book, { role: "owner" }, C, { name: "  Rajesh   Sharma ", phone: "9876543210", address: "Shop 4, Station Road", note: "" });
    expect(r).toMatchObject({ ok: true, changed: ["name", "address"], data: { k: "CUSTOMER_EDIT", ver: 1, customerId: C, set: { name: "Rajesh Sharma", address: "Shop 4, Station Road" }, was: { name: "Raju Sharma", address: null } } });
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { name: "Raju Sharma", phone: "+91 98765-43210" })).toEqual({ ok: false, problem: "nothing_changed" });
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, {})).toEqual({ ok: false, problem: "nothing_changed" });
  });
  it("phone numbers: Indian mobiles in every usual spelling, international with +, landlines with STD code; nothing else", () => {
    for (const p of ["9876543210", "+91 98765 43210", "+91-98765-43210", "091 98765 43210", "098765 43210", "919876543210", "९८७६५४३२१०", "৯৮৭৬৫৪৩২১০", "(98765) 43210"]) expect(normalizePhone(p), p).toEqual({ ok: true, value: "9876543210" });
    expect(normalizePhone("+44 20 7946 0958")).toEqual({ ok: true, value: "+442079460958" });
    expect(normalizePhone("033 2456 7890")).toEqual({ ok: true, value: "03324567890" });
    expect(normalizePhone("")).toEqual({ ok: true, value: "" });
    for (const p of ["12345", "5876543210", "98765432", "phone", "98765 43210 ext 2", "+0 123", "+91 58765 43210", "00 44 20 7946"]) expect(normalizePhone(p).ok, p).toBe(false);
    const o = shopWithHistory();
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { phone: "+91 91234 56789" })).toMatchObject({ ok: true, data: { set: { phone: "9123456789" }, was: { phone: "9876543210" } } });
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { phone: "12345" })).toMatchObject({ ok: false, problem: "invalid", fields: { phone: "bad_phone" } });
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { altPhone: "99887 76655" })).toMatchObject({ ok: true, data: { set: { altPhone: "9988776655" } } });
  });
  it("a name is required, needs letters, has no control or direction-override characters; Hindi, Bengali and mixed names are kept as typed", () => {
    const o = shopWithHistory(), bad = (name: string) => buildCustomerEdit(o.book, { role: "owner" }, C, { name });
    expect(bad("")).toMatchObject({ problem: "invalid", fields: { name: "name_required" } });
    expect(bad("   \t ")).toMatchObject({ problem: "invalid", fields: { name: "name_required" } });
    expect(bad("12345")).toMatchObject({ problem: "invalid", fields: { name: "no_letters" } });
    expect(bad("Raju\u0000")).toMatchObject({ problem: "invalid", fields: { name: "bad_characters" } });
    expect(bad("Raju\u202Eamrahs")).toMatchObject({ problem: "invalid", fields: { name: "bad_characters" } });
    expect(bad("R".repeat(81))).toMatchObject({ problem: "invalid", fields: { name: "too_long" } });
    for (const name of ["रमेश शर्मा", "রমেশ শর্মা", "Ramesh भाई", "র‍্যাব আলি", "D'Souza & Sons (No. 2)", "Mohd. Iqbal-Khan"]) {
      const r = buildCustomerEdit(o.book, { role: "owner" }, C, { name });
      expect(r, name).toMatchObject({ ok: true, data: { set: { name: name.normalize("NFC") } } });
      if (r.ok) expect(parseEv(o.create(r.data)).ok, name).toBe(true);
    }
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { address: "x".repeat(161) })).toMatchObject({ problem: "invalid", fields: { address: "too_long" } });
  });
  it("clears an optional field; several fields at once; unknown customer and unknown field are refused", () => {
    const o = shopWithHistory();
    edit(o, { note: "near temple", address: "Lane 2" });
    expect(o.book.customers.get(C)).toMatchObject({ note: "near temple", address: "Lane 2" });
    const r = edit(o, { note: "", phone: "" });
    expect(r.data).toMatchObject({ set: { note: null, phone: null }, was: { note: "near temple", phone: "9876543210" } });
    expect(o.book.customers.get(C)).toMatchObject({ name: "Raju Sharma", address: "Lane 2" });
    expect(o.book.customers.get(C)!.phone).toBeUndefined(); expect(o.book.customers.get(C)!.note).toBeUndefined();
    expect(buildCustomerEdit(o.book, { role: "owner" }, "cust-nobody-01", { name: "X" })).toEqual({ ok: false, problem: "unknown_customer" });
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { openingDuePaise: 0 })).toEqual({ ok: false, problem: "unknown_field" });
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { customerId: "cust-other-01" })).toEqual({ ok: false, problem: "unknown_field" });
  });
  it("possible duplicates: same number in any spelling, same name or alias; a warning only", () => {
    const o = shopWithHistory();
    o.create({ k: "CUSTOMER_SAVED", customerId: "cust-other-01", name: "Rajesh Sharma", phone: "+91 91234 56789", isNew: true });
    const d = possibleDuplicates(o.book, C, { name: "rajesh  sharma", phone: "091234 56789" });
    expect(d.samePhone.map((x) => x.customerId)).toEqual(["cust-other-01"]); expect(d.sameName.map((x) => x.customerId)).toEqual(["cust-other-01"]);
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { name: "Rajesh Sharma" }).ok).toBe(true); // two real people may share a name
    expect(possibleDuplicates(o.book, C, { name: "Raju Sharma" }).sameName).toEqual([]); // not a duplicate of itself
  });
  it("the stored form is enforced by the schema: no money, no id change, no unknown field, no uncleaned value", () => {
    const o = shopWithHistory(), base = { k: "CUSTOMER_EDIT", ver: 1, customerId: C } as const;
    const ev = (data: unknown) => ({ ...o.create({ ...base, set: { name: "Ok Name" }, was: { name: "Raju Sharma" } }), data }) as unknown as Ev;
    const bad: unknown[] = [
      { ...base, set: { openingDuePaise: 0 }, was: { openingDuePaise: 100_000 } },
      { ...base, set: { name: "X", duePaise: 0 }, was: { name: "Raju Sharma", duePaise: 1 } },
      { ...base, set: { customerId: "cust-other-01" }, was: { customerId: C } },
      { ...base, set: {}, was: {} },
      { ...base, set: { name: null }, was: { name: "Raju Sharma" } },
      { ...base, set: { name: " Raju" }, was: { name: "Raju Sharma" } },
      { ...base, set: { phone: "+91 98765 43210" }, was: { phone: null } },
      { ...base, set: { name: "A" }, was: {} },
      { ...base, set: { name: "A" }, was: { name: "B" }, amountPaise: 5 },
      { k: "CUSTOMER_EDIT", customerId: C, set: { name: "A" }, was: { name: "B" } },
    ];
    for (const d of bad) expect(parseEv(ev(d)).ok, JSON.stringify(d)).toBe(false);
    expect(parseEv(ev({ ...base, set: { phone: "9123456789", note: null }, was: { phone: "old free text 98", note: "x" } })).ok).toBe(true);
  });
});

describe("customer edit: permissions", () => {
  it("owner and an allowed helper may edit; a helper with editing (or seeing customers) switched off may not, on the phone and at the store", () => {
    const o = shopWithHistory(), h = helperPh(); sync(o, h);
    expect(buildCustomerEdit(h.book, { role: "helper", denied: [] }, C, { name: "Rajesh" }).ok).toBe(true);
    expect(buildCustomerEdit(h.book, { role: "helper", denied: ["edit_customer"] }, C, { name: "Rajesh" })).toEqual({ ok: false, problem: "permission_denied" });
    expect(buildCustomerEdit(h.book, { role: "helper", denied: ["view_customers"] }, C, { name: "Rajesh" })).toEqual({ ok: false, problem: "permission_denied" });
    const e = h.create({ k: "CUSTOMER_EDIT", ver: 1, customerId: C, set: { name: "Rajesh" }, was: { name: "Raju Sharma" } });
    expect(allowed("helper", e)).toBeNull(); expect(allowed("owner", e)).toBeNull();
    expect(allowed("helper", e, ["edit_customer"])).toMatch(/switched off/);
    expect(allowed("helper", e, ["view_customers"])).toMatch(/may not see customers/);
    expect(allowed("helper", { ...e, data: { k: "CUSTOMER_ALIAS", customerId: C, alias: "Raju", op: "add" } })).toMatch(/only the owner/);
    expect(viewFor("helper", { denied: ["view_customers"], granted: [] }, e)).toBeNull();
    expect(viewFor("helper", { denied: [], granted: [] }, e)).toBe(e);
  });
});

describe("customer edit: money never moves", () => {
  it("rename, new phone, address and note: every balance, sale, repayment, return, report and audit figure is identical", () => {
    const o = shopWithHistory(), before = money(o);
    // worked out by hand: 1,000 opening + 2,000 udhaar − 500 repaid + 25 credit (the cancelled ₹100 counts for nothing)
    expect(before.due!.value).toBe(100_000 + 200_000 - 50_000 + 2_500);
    expect(before.stock!.value).toBe(100 + 300 - 200 - 10 + 10);
    const ids = o.book.events.filter((e) => "customerId" in e.data && e.data.customerId === C).map((e) => e.id);
    edit(o, { name: "Rajesh Sharma", phone: "9123456789", address: "Lane 2", note: "tall" });
    edit(o, { name: "Rajesh K. Sharma" });
    expect(money(o)).toEqual(before);
    expect(o.book.customers.get(C)).toMatchObject({ customerId: C, name: "Rajesh K. Sharma", openingDuePaise: 100_000, phone: "9123456789" });
    // the same entries still belong to the same customer id, and each still has its old content
    for (const id of ids) expect((o.book.byId.get(id)!.data as { customerId: string }).customerId).toBe(C);
    // ledger rebuilt from the full event set, in any order, gives the same book
    const evs = [...o.events.values()];
    expect(fingerprint(project([...evs].reverse()))).toBe(fingerprint(o.book));
    expect(fingerprint(project([...evs].sort((a, b) => (a.id < b.id ? -1 : 1))))).toBe(fingerprint(o.book));
  });
  it("a second 'new customer' save of the same id can never add the old balance again (projection, audit and the shop computer)", () => {
    const o = shopWithHistory(), due = o.book.due.get(C)!.value;
    o.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true, openingDuePaise: 100_000 });
    expect(o.book.due.get(C)!.value).toBe(due);
    expect(o.book.customers.get(C)!.openingDuePaise).toBe(100_000);
    expect(auditAccounts(o.book).issues).toEqual([]);
    const has = (customer: boolean, elsewhere = false) => ({ customer: () => customer, product: () => false, customerElsewhere: () => elsewhere });
    const anEdit = { data: { k: "CUSTOMER_EDIT", ver: 1, customerId: C, set: { name: "X" }, was: { name: "Y" } } } as const;
    expect(refProblem({ data: { k: "CUSTOMER_SAVED", customerId: C, name: "X", isNew: true } }, has(true))).toMatch(/already exists/);
    expect(refProblem(anEdit, has(false, true))).toMatch(/another shop/);
    expect(refProblem(anEdit, has(false))).toBeNull(); // not here yet: kept, it waits for the customer
    expect(refProblem(anEdit, has(true))).toBeNull();
  });
  it("the history keeps the old values as they were written", () => {
    const o = shopWithHistory(), e = edit(o, { name: "Rajesh Sharma", phone: "" });
    edit(o, { name: "Rajesh K" });
    const d = say(e, o.book, "en");
    expect(d.title).toContain("Rajesh K"); expect(d.detail).toBe("name: Raju Sharma → Rajesh Sharma · phone: 9876543210 → (empty)");
    for (const l of ["hi", "bn"] as const) expect(say(e, o.book, l).detail).toContain("Raju Sharma");
  });
});

describe("customer edit: two phones", () => {
  it("1-3: an edit from either phone, made offline, survives a restart and reaches the other phone", () => {
    const o = shopWithHistory(), h = helperPh(); sync(o, h);
    edit(o, { name: "Rajesh Sharma" });
    const o2 = owner(); o2.ingest(o.events.values()); // restart: the same entries from storage
    expect(o2.book.customers.get(C)!.name).toBe("Rajesh Sharma");
    edit(h, { phone: "9123456789" }); // helper, offline
    sync(o2, h);
    for (const d of [o2, h]) expect(d.book.customers.get(C)).toMatchObject({ name: "Rajesh Sharma", phone: "9123456789" });
    expect(fingerprint(o2.book)).toBe(fingerprint(h.book));
  });
  it("4: different fields changed offline on both phones are both kept, no conflict", () => {
    const o = shopWithHistory(), h = helperPh(); sync(o, h);
    edit(o, { address: "Lane 2" }); edit(h, { phone: "9123456789" });
    sync(o, h);
    for (const d of [o, h]) { expect(d.book.customers.get(C)).toMatchObject({ address: "Lane 2", phone: "9123456789", name: "Raju Sharma" }); expect(d.book.customerConflicts).toEqual([]); }
    expect(fingerprint(o.book)).toBe(fingerprint(h.book));
  });
  it("5: the same field changed differently on both phones is kept side by side until the owner chooses; a helper cannot settle it", () => {
    const o = shopWithHistory(), h = helperPh(); sync(o, h);
    edit(o, { name: "Rajesh Sharma" }); edit(h, { name: "Raju Verma" });
    sync(o, h);
    for (const d of [o, h]) {
      expect(d.book.customerConflicts).toHaveLength(1);
      expect(d.book.customerConflicts[0]).toMatchObject({ customerId: C, field: "name" });
      expect(d.book.customerConflicts[0].proposals.map((p) => p.value).sort()).toEqual(["Rajesh Sharma", "Raju Verma"]);
      expect(d.book.customers.get(C)!.disputedFields).toEqual(["name"]);
    }
    expect(fingerprint(o.book)).toBe(fingerprint(h.book)); // the same name is shown on both meanwhile
    edit(h, { name: "Raju V" }); sync(o, h); // a helper writing after seeing it adds one more proposal
    expect(o.book.customerConflicts[0].proposals).toHaveLength(3);
    // the owner chooses the value already shown: still written, and it closes the disagreement
    const shown = o.book.customers.get(C)!.name;
    expect(buildCustomerEdit(o.book, { role: "owner" }, C, { name: shown }).ok).toBe(false);
    edit(o, { name: "Rajesh Sharma" }, ["name"]); sync(o, h);
    for (const d of [o, h]) { expect(d.book.customerConflicts).toEqual([]); expect(d.book.customers.get(C)!.name).toBe("Rajesh Sharma"); expect(d.book.customers.get(C)!.disputedFields).toBeUndefined(); }
    expect(fingerprint(o.book)).toBe(fingerprint(h.book));
  });
  it("6: an udhaar sale on one phone while the other renames: both stand, balance and identity are right", () => {
    const o = shopWithHistory(), h = helperPh(); sync(o, h);
    const due = o.book.due.get(C)!.value;
    h.create(sale("prod-maggi", 5, 0, C)); // ₹50 udhaar for the customer, by id
    edit(o, { name: "Rajesh Sharma" });
    sync(o, h);
    for (const d of [o, h]) { expect(d.book.due.get(C)!.value).toBe(due + 5_000); expect(d.book.customers.get(C)!.name).toBe("Rajesh Sharma"); expect(d.book.conflicts.filter((c) => c.open)).toEqual([]); }
    expect(fingerprint(o.book)).toBe(fingerprint(h.book));
  });
  it("7 and out of order: repeated sync adds nothing; an edit that arrives before its customer waits, then applies", () => {
    const o = shopWithHistory(), h = helperPh(); sync(o, h);
    edit(o, { name: "Rajesh Sharma" });
    for (let i = 0; i < 3; i++) sync(o, h);
    expect(h.events.size).toBe(o.events.size);
    expect([...h.events.values()].filter((e) => e.data.k === "CUSTOMER_EDIT")).toHaveLength(1);
    const late = helperPh(), all = [...o.events.values()], edits = all.filter((e) => e.data.k === "CUSTOMER_EDIT");
    late.ingest(edits);
    expect(late.book.customers.has(C)).toBe(false); expect(late.book.status.get(edits[0].id)).toBe("waiting");
    late.ingest(all);
    expect(late.book.customers.get(C)!.name).toBe("Rajesh Sharma"); expect(fingerprint(late.book)).toBe(fingerprint(o.book));
  });
});

describe("customer edit: the shop computer", () => {
  function store(file = ":memory:") {
    const s = new Store(file);
    const own = s.createShop({ shopName: "Edit Kirana", ownerName: "Meena", deviceName: "Owner phone", login: "meena-edit@mail.com", password: "meena-edit-pass" });
    s.addHelper(s.auth(own.token), { name: "Raju", login: "raju-edit@mail.com", password: "raju-edit-pass" });
    const hc = s.login({ login: "raju-edit@mail.com", password: "raju-edit-pass", deviceName: "Helper phone" });
    const dev = (c: { deviceId: string; memberId: string }, name: string, actor: string, role: "owner" | "helper") => new DeviceCore({ deviceId: c.deviceId, deviceName: name, actorId: c.memberId, actorName: actor, role });
    return { s, own, hc, o: dev(own, "Owner phone", "Meena", "owner"), h: dev(hc, "Helper phone", "Raju", "helper") };
  }
  const pushAll = (s: Store, token: string, d: DeviceCore) => s.push(s.auth(token), [...d.events.values()].filter((e) => e.deviceId === d.ident.deviceId).sort((a, b) => a.seq - b.seq)).acks.map((a) => a.status);
  const pullInto = (s: Store, token: string, d: DeviceCore) => d.ingest(s.pull(s.auth(token), 0, 1000).events.map((x) => x.ev));
  it("accepts an owner's and a helper's edit, refuses unknown and cross-shop customers, refuses a switched-off helper, and never stores twice", () => {
    const { s, own, hc, o, h } = store();
    o.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true, openingDuePaise: 100_000 });
    edit(o, { name: "Rajesh Sharma" });
    expect(pushAll(s, own.token, o)).toEqual(["accepted", "accepted"]);
    expect(pushAll(s, own.token, o)).toEqual(["duplicate", "duplicate"]);
    pullInto(s, hc.token, h);
    expect(h.book.customers.get(C)!.name).toBe("Rajesh Sharma");
    edit(h, { phone: "9123456789" });
    expect(pushAll(s, hc.token, h)).toEqual(["accepted"]);
    // another shop on the SAME shop computer, with its own customer: an edit of that customer from this shop is refused
    const other = s.createShop({ shopName: "Other Kirana", ownerName: "Gita", deviceName: "Gita phone", login: "gita-other@mail.com", password: "gita-other-pass" });
    const x = new DeviceCore({ deviceId: other.deviceId, deviceName: "Gita phone", actorId: other.memberId, actorName: "Gita", role: "owner" });
    x.create({ k: "CUSTOMER_SAVED", customerId: "cust-elsewhere1", name: "Elsewhere", isNew: true, openingDuePaise: 5_000 });
    expect(pushAll(s, other.token, x)).toEqual(["accepted"]);
    h.create({ k: "CUSTOMER_EDIT", ver: 1, customerId: "cust-elsewhere1", set: { name: "Mine now" }, was: { name: "Elsewhere" } });
    const r = s.push(s.auth(hc.token), [[...h.events.values()].find((e) => e.data.k === "CUSTOMER_EDIT" && e.data.customerId === "cust-elsewhere1")!]).acks[0];
    expect(r).toMatchObject({ status: "rejected", reason: "this customer belongs to another shop" });
    expect(project(s.pull(s.auth(other.token), 0, 1000).events.map((e) => e.ev)).customers.get("cust-elsewhere1")!.name).toBe("Elsewhere");
    expect(s.pull(s.auth(own.token), 0, 1000).events.some((e) => e.ev.data.k === "CUSTOMER_SAVED" && e.ev.data.customerId === "cust-elsewhere1")).toBe(false);
    // a customer this shop has not received YET (made on a phone that has not synced): kept, shown as waiting, no customer is invented
    h.create({ k: "CUSTOMER_EDIT", ver: 1, customerId: "cust-notyet01", set: { name: "Later Name" }, was: { name: "First Name" } });
    const w = s.push(s.auth(hc.token), [[...h.events.values()].find((e) => e.data.k === "CUSTOMER_EDIT" && e.data.customerId === "cust-notyet01")!]).acks[0];
    expect(w.status).toBe("accepted");
    const shopBook = project(s.pull(s.auth(own.token), 0, 1000).events.map((e) => e.ev));
    expect(shopBook.customers.has("cust-notyet01")).toBe(false);
    expect(shopBook.status.get(w.id)).toBe("waiting");
    // a second "new customer" with the same id would add the old balance again: refused
    o.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true, openingDuePaise: 100_000 });
    expect(pushAll(s, own.token, o).at(-1)).toBe("rejected");
    // the owner switches editing off for the helper
    const hm = s.auth(hc.token).memberId;
    s.setPermissions(s.auth(own.token), hm, ["edit_customer"]);
    edit(h, { address: "Lane 2" });
    const last = s.push(s.auth(hc.token), [[...h.events.values()].sort((a, b) => b.seq - a.seq)[0]]).acks[0];
    expect(last).toMatchObject({ status: "rejected" }); expect((last as { reason: string }).reason).toMatch(/switched off/);
    expect(s.pull(s.auth(hc.token), 0, 1000).me.denied).toEqual(["edit_customer"]);
    expect(s.pull(s.auth(own.token), 0, 1000).me.denied).toEqual([]);
    // a helper who may not see customers is not sent profile edits at all
    s.setPermissions(s.auth(own.token), hm, ["view_customers"]);
    expect(s.pull(s.auth(hc.token), 0, 1000).events.filter((e) => e.ev.data.k === "CUSTOMER_EDIT" || e.ev.data.k === "CUSTOMER_SAVED")).toEqual([]);
    // the shop computer's book: one edit each, the balance unchanged
    const book = project(s.pull(s.auth(own.token), 0, 1000).events.map((e) => e.ev));
    expect(book.customers.get(C)).toMatchObject({ name: "Rajesh Sharma", phone: "9123456789" }); expect(book.due.get(C)!.value).toBe(100_000);
  });
  it("8: a removed phone's edit is refused; an interrupted push resumes; a restart of the shop computer keeps everything", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-cedit-")), file = path.join(dir, "t.sqlite");
    try {
      const { s, own, hc, o, h } = store(file);
      o.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true });
      pushAll(s, own.token, o); pullInto(s, hc.token, h);
      const e1 = edit(h, { name: "Rajesh" }), e2 = edit(h, { note: "tall" });
      expect(s.push(s.auth(hc.token), [e2]).acks[0].status).toBe("gap"); // the first entry was cut off on the way
      expect(s.push(s.auth(hc.token), [e1, e2]).acks.map((a) => a.status)).toEqual(["accepted", "accepted"]);
      s.db.close();
      const s2 = new Store(file);
      expect(project(s2.pull(s2.auth(own.token), 0, 1000).events.map((x) => x.ev)).customers.get(C)).toMatchObject({ name: "Rajesh", note: "tall" });
      s2.revoke(s2.auth(own.token), hc.deviceId);
      edit(h, { name: "Someone else" });
      expect(() => s2.push(s2.auth(hc.token), [[...h.events.values()].sort((a, b) => b.seq - a.seq)[0]])).toThrow();
      expect(project(s2.pull(s2.auth(own.token), 0, 1000).events.map((x) => x.ev)).customers.get(C)!.name).toBe("Rajesh");
      s2.db.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("customer edit: no-computer mode (the owner's phone is the hub)", () => {
  it("tells a helper what is switched off, and refuses his edit and an edit of an unknown customer", async () => {
    const { Hub, MemoryLog, newHubState } = await import("@/core/ledger/hub");
    const { state, owner } = newHubState({ shopName: "Edit Kirana", ownerName: "Meena", deviceName: "Owner phone" });
    const hub = new Hub(state, new MemoryLog());
    const inv = await hub.createInvite();
    const j = await hub.handle({ op: "join", code: inv.code, name: "Raju", deviceName: "Helper phone" });
    const hc = j.body as { token: string; deviceId: string; memberId: string; deviceName: string; memberName: string };
    const h = new DeviceCore({ deviceId: hc.deviceId, deviceName: hc.deviceName, actorId: hc.memberId, actorName: hc.memberName, role: "helper" });
    const push = async (ev: Ev) => ((await hub.handle({ op: "push", token: hc.token, events: [JSON.parse(JSON.stringify(ev))] })).body as { acks: { status: string; reason?: string }[] }).acks[0];
    const me = async (token: string) => ((await hub.handle({ op: "pull", token, after: 0, limit: 10 })).body as { me: { denied: string[] } }).me.denied;

    expect((await push(h.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true }))).status).toBe("accepted");
    const ghost = buildCustomerEdit(project([...h.events.values()]), { role: "helper" }, C, { name: "Rajesh Sharma" });
    if (!ghost.ok) throw new Error(ghost.problem);
    // an edit of a customer the hub has not received yet is kept and waits; no customer is invented
    expect((await push(h.create({ ...ghost.data, customerId: "cust-nowhere" }))).status).toBe("accepted");
    const hubBook = project(((await hub.handle({ op: "pull", token: owner.token, after: 0, limit: 100 })).body as { events: { ev: Ev }[] }).events.map((x) => x.ev));
    expect(hubBook.customers.has("cust-nowhere")).toBe(false);
    // a second "new customer" save of an existing id is still refused
    expect((await push(h.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true }))).status).toBe("rejected");
    expect(await me(hc.token)).toEqual([]);

    await hub.setPermissions(hc.memberId, ["edit_customer"]);
    expect(await me(hc.token)).toEqual(["edit_customer"]);
    expect(await me(owner.token)).toEqual([]);
    // the owner's Phones screen in no-computer mode reads this list
    expect(hub.members().find((m) => m.id === hc.memberId)).toMatchObject({ role: "helper", denied: ["edit_customer"], granted: [] });
    await expect(hub.setPermissions(owner.memberId, ["edit_customer"])).rejects.toThrow(/owner cannot be restricted/);
    const r = buildCustomerEdit(project([...h.events.values()]), { role: "helper", denied: ["edit_customer"] }, C, { name: "Rajesh Sharma" });
    expect(r.ok ? "" : r.problem).toBe("permission_denied");
    expect((await push(h.create(ghost.data))).status).toBe("rejected");
  });
});

describe("customer edit: Tara", () => {
  it("finds the customer by the new name, not the old one; the old name only if the owner keeps it; a preview made before a rename is refused", async () => {
    clock.now = Date.UTC(2025, 0, 10, 6, 30);
    const s = await makeShop(), o = s.owner, t = new TaraCommands({ sink: o.sink, now: () => clock.now, tzOffsetMin: 330 });
    o.make({ k: "PRODUCT_SAVED", ...maggi } as EventData);
    o.make({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true, openingDuePaise: 10_000 });
    const lines = [{ productId: "prod-maggi", qtyBase: 2 }];
    const a = await t.execute({ command: "sale.credit", input: { customerId: C, lines }, idempotencyKey: "kedit0000001" });
    if (a.status !== "needs_confirmation") throw new Error(JSON.stringify(a));
    expect(a.preview.numbers.customerName).toBe("Raju Sharma");
    const r = buildCustomerEdit(o.book, { role: "owner" }, C, { name: "Rajesh Sharma" }); if (!r.ok) throw new Error("x");
    o.make(r.data);
    const sales = o.book.events.filter((e) => e.data.k === "SALE").length;
    expect(await t.execute({ command: "sale.credit", input: { customerId: C, lines }, idempotencyKey: "kedit0000001", confirmation: { previewHash: a.previewHash } })).toMatchObject({ code: "stale_preview" });
    expect(o.book.events.filter((e) => e.data.k === "SALE").length).toBe(sales);
    const found = await t.execute({ command: "customer.balance", input: { query: "Rajesh" } });
    expect(JSON.stringify(found)).toContain(C);
    expect(JSON.stringify(await t.execute({ command: "customer.balance", input: { query: "Raju" } }))).not.toContain(C);
    expect(o.book.customers.get(C)!.aliases).toBeUndefined(); // an old name never becomes an alias by itself
  });
});
