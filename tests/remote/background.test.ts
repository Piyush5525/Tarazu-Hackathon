// Sending while the app is closed (the service worker's part). Same relay code and phone databases as the other tests; fictional shop.
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { backgroundSend } from "@/core/sync/background";
import type { EventData } from "@/core/ledger/types";
import { maggi, sale } from "./shop";
import { join, ownerPhone, Relay, type Phone } from "./world";

vi.setConfig({ testTimeout: 60_000 });
const wake = (p: Phone, open = false) => backgroundSend({ open, name: p.db.name, fetch: p.ctx.fetch, lock: p.ctx.lock });
async function shop() { const relay = new Relay(), owner = await ownerPhone(relay); await owner.make(maggi(100) as EventData); const h = await join(owner, "Ravi"); for (let i = 0; i < 2; i++) { await owner.sync(true); await h.sync(true); } return { relay, owner, h }; }

describe("while the app is closed", () => {
  it("a helper's sale made offline goes to the relay, and is 'synced' only after the owner's phone has it", async () => {
    const { owner, h } = await shop(); h.online = false; const s = await h.make(sale(2, "cash")); expect(await wake(h)).toBe("again"); // still no internet: the browser tries later
    h.online = true; expect(await wake(h)).toBe("sent"); expect(await h.counts()).toMatchObject({ local: 1, atRelay: 1 });
    await owner.sync(); expect(owner.core.events.has(s.id)).toBe(true);
    await h.restart(); await h.sync(); expect(await h.counts()).toMatchObject({ local: 0, atRelay: 0 }); expect(owner.core.events.size).toBe(h.core.events.size);
  });
  it("does nothing when nothing waits, while a page is open, or on a phone without a shop", async () => {
    const { relay, h } = await shop(), n = relay.log.length; expect(await wake(h)).toBe("nothing"); expect(relay.log.length).toBe(n);
    await h.make(sale(1, "cash")); expect(await wake(h, true)).toBe("again"); expect(relay.log.length).toBe(n);
    expect(await backgroundSend({ open: false, name: "no-such-shop" })).toBe("nothing");
  });
  it("woken twice, and killed half way: the sale counts once", async () => {
    const { relay, owner, h } = await shop(); await h.make(sale(3, "cash")); let lose = true;
    relay.onReply = (p, r) => { if (lose && p === "/v1/mail") { lose = false; throw new TypeError("Failed to fetch"); } return r; }; // it arrived, the answer did not
    expect(await wake(h)).toBe("again"); expect(await wake(h)).toBe("sent"); await wake(h);
    await owner.sync(); await owner.sync(); expect([...owner.core.events.values()].filter((e) => e.data.k === "SALE")).toHaveLength(1);
  });
  it("a removed helper's phone sends nothing into the shop", async () => {
    const { owner, h } = await shop(); await owner.ctx.lock(async () => (await owner.hub()).revoke(h.creds.deviceId)); await owner.sync(true);
    const s = await h.make(sale(1, "cash")); await wake(h).catch(() => {}); await owner.sync(true); expect(owner.core.events.has(s.id)).toBe(false); expect(await h.state(s.id)).toBeTruthy(); // kept on that phone, never deleted
  });
});
