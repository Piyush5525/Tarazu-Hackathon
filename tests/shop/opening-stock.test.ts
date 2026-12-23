// Opening stock is counted once per item: the same "new item" entry delivered again, a second "new item" entry for an item that already exists
// (an older app, a replayed import, a hand-made request), offline phones and a rebuild of the book. Real stock movements are never dropped.
// Every expected figure below is worked out by hand in the comment next to it. Fictional shop data only.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { fingerprint, project } from "@/core/ledger/project";
import { auditAccounts } from "@/core/shop/accounting";
import { projectBatches } from "@/core/shop/batches";
import type { Ev } from "@/core/ledger/types";
import { ident, maggi, sale } from "../helpers";

const P = "prod-maggi";
const owner = () => new DeviceCore(ident("owner-ph", "owner", "Meena"), () => 1_000);
const helperPh = () => new DeviceCore(ident("helper-ph", "helper", "Raju H"), () => 2_000);
const stockOf = (evs: Ev[]) => project(evs).stock.get(P)?.value;
const opening = (n: number) => ({ k: "PRODUCT_SAVED" as const, ...maggi, isNew: true, openingBase: n });

describe("opening stock counts once", () => {
  it("the same entry delivered again, or replayed in another order, is one entry", () => {
    const o = owner();
    o.create(opening(40));
    o.create({ k: "STOCK_IN", productId: P, qtyBase: 25 });
    o.create(sale(P, 5, "all"));
    const evs = [...o.events.values()];
    // 40 opening + 25 received - 5 sold = 60
    expect(stockOf(evs)).toBe(60);
    expect(stockOf([...evs, ...evs, evs[0]])).toBe(60);
    expect(fingerprint(project([...evs].reverse()))).toBe(fingerprint(project(evs)));
    const h = helperPh(); h.ingest(evs); h.ingest(evs);
    expect(h.book.stock.get(P)!.value).toBe(60);
  });

  it("a second 'new item' entry for an item that already exists does not add its opening stock again", () => {
    const o = owner();
    o.create(opening(40));
    o.create({ k: "STOCK_IN", productId: P, qtyBase: 25 });
    // an older app (or a replayed import) saves the same item as new again, with an opening figure
    o.create({ ...opening(40), name: "Maggi 70g" });
    const evs = [...o.events.values()];
    // 40 opening + 25 received = 65; the second opening is not stock that arrived
    expect(stockOf(evs)).toBe(65);
    expect(project(evs).products.get(P)!.name).toBe("Maggi 70g"); // the details still update
    expect(project(evs).products.get(P)!.openingBase).toBe(40);
    expect(auditAccounts(project(evs)).issues).toEqual([]);
  });

  it("two phones each create the item offline as new: the first in the book's order counts, the same on both phones and after a rebuild", () => {
    const o = owner(), h = helperPh();
    o.create(opening(40));                      // owner phone, at t=1000
    h.create(opening(30));                      // helper phone, at t=2000, has not seen the owner's entry
    h.create({ k: "STOCK_IN", productId: P, qtyBase: 10 });
    const all = [...o.events.values(), ...h.events.values()];
    o.ingest(all); h.ingest(all);
    // one opening (whichever comes first in the book's fixed order) + 10 received; never 40 + 30 + 10 = 80
    const first = project(all).events.find((e) => e.data.k === "PRODUCT_SAVED")!.data as { openingBase: number };
    expect(o.book.stock.get(P)!.value).toBe(first.openingBase + 10);
    expect(h.book.stock.get(P)!.value).toBe(o.book.stock.get(P)!.value);
    expect(fingerprint(project([...all].reverse()))).toBe(fingerprint(o.book));
  });

  it("real stock movements are unchanged: receipts, sales, counts, cancellations", () => {
    const o = owner();
    o.create(opening(40));
    o.create({ k: "STOCK_IN", productId: P, qtyBase: 25 });
    o.create({ k: "STOCK_IN", productId: P, qtyBase: 25 });   // a second, real delivery of the same size
    const s = o.create(sale(P, 12, "all"));
    o.create({ k: "REVERSAL", targetId: s.id });             // that sale cancelled: the 12 come back
    o.create(sale(P, 3, "all"));
    o.create({ k: "PRODUCT_SAVED", ...maggi, isNew: undefined, openingBase: undefined, ratePaise: 1200 }); // a price edit
    // 40 + 25 + 25 - 12 + 12 - 3 = 87
    expect(o.book.stock.get(P)!.value).toBe(87);
  });

  it("batches follow the corrected figure (no phantom unbatched lot)", () => {
    const o = owner();
    o.create(opening(40));
    o.create({ ...opening(40) });
    const b = projectBatches(o.book, { viewer: "owner" });
    const lots = [...b.batches.values()].filter((x) => x.productId === P);
    // only the 40 opening packets, as one undated lot
    expect(lots.reduce((n, x) => n + x.qtyRemainingRaw, 0)).toBe(40);
  });
});

describe("opening stock: the shop computer", () => {
  it("refuses a second 'new item' entry for an item it already has, accepts an edit, and keeps the stock right", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tz-open-"));
    try {
      const s = new Store(path.join(dir, "t.db"));
      const own = s.createShop({ shopName: "Open Kirana", ownerName: "Meena", deviceName: "Owner phone", login: "meena-open@mail.com", password: "meena-open-pass" });
      const o = new DeviceCore({ deviceId: own.deviceId, deviceName: own.deviceName, actorId: own.memberId, actorName: own.memberName, role: "owner" }, () => 1_000);
      const a = s.auth(own.token);
      const push = (e: Ev) => s.push(a, [e]).acks[0];
      const e1 = o.create(opening(40));
      expect(push(e1).status).toBe("accepted");
      expect(push(e1).status).toBe("duplicate");
      expect(push(o.create({ k: "STOCK_IN", productId: P, qtyBase: 25 })).status).toBe("accepted");
      const again = push(o.create(opening(40)));
      expect(again.status).toBe("rejected");
      expect(push(o.create({ k: "PRODUCT_SAVED", ...maggi, isNew: undefined, openingBase: undefined, ratePaise: 1200 })).status).toBe("accepted");
      const book = project(s.pull(a, 0, 1000).events.map((x) => x.ev));
      // 40 + 25 = 65, price now ₹12
      expect(book.stock.get(P)!.value).toBe(65);
      expect(book.products.get(P)!.ratePaise).toBe(1200);
      s.db.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
