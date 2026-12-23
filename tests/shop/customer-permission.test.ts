// The phone's own save step (command(), IndexedDB faked in memory) with the real server Store: once a helper's phone knows the owner switched
// customer management off, no screen can record a new customer or a customer edit; before that, the existing offline rule stands (saved here,
// refused by the shop computer). Fictional data only.
import "fake-indexeddb/auto";
import Dexie from "dexie";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { allowed } from "@/core/ledger/schema";
import type { Ev, EventData } from "@/core/ledger/types";

const C = "cust-raju-0001", OFF = ["edit_customer"];
let store: Store, online = true, own: ReturnType<Store["createShop"]>, helperId = "";
const route = (url: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : {}, tok = (init?.headers as Record<string, string> | undefined)?.authorization?.slice(7);
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  try {
    if (url === "/api/auth/login") return json(store.login(body));
    if (url === "/api/sync/push") return json(store.push(store.auth(tok), body.events));
    if (url.startsWith("/api/sync/pull")) { const u = new URL(url, "http://x"); return json(store.pull(store.auth(tok), +(u.searchParams.get("after") ?? 0), +(u.searchParams.get("limit") ?? 300))); }
  } catch (e) { return json({ error: (e as { code?: string }).code ?? "error" }, (e as { status?: number }).status ?? 500); }
  return json({ error: "not_found" }, 404);
};
const client = () => import("@/core/ledger/client");
const setDenied = (denied: string[]) => store.setPermissions(store.auth(own.token), helperId, denied);
const newCustomer = (id: string): EventData => ({ k: "CUSTOMER_SAVED", customerId: id, name: "Naya Grahak", isNew: true });
const edit: EventData = { k: "CUSTOMER_EDIT", ver: 1, customerId: C, set: { name: "Rajesh Sharma" }, was: { name: "Raju Sharma" } };

beforeEach(async () => {
  store = new Store(":memory:"); online = true; await Dexie.delete("tarazu-retail-v1"); vi.resetModules();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { if (!online) throw new TypeError("network down"); return route(url, init); });
  own = store.createShop({ shopName: "Perm Kirana", ownerName: "Meena", deviceName: "Owner phone", login: "meena-perm@mail.com", password: "meena-perm-pass" });
  store.addHelper(store.auth(own.token), { name: "Raju", login: "raju-perm@mail.com", password: "raju-perm-pass" });
  helperId = store.members(store.auth(own.token)).find((m) => m.role === "helper")!.id;
  const o = new DeviceCore({ deviceId: own.deviceId, deviceName: "Owner phone", actorId: own.memberId, actorName: "Meena", role: "owner" });
  store.push(store.auth(own.token), [o.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Raju Sharma", isNew: true, openingDuePaise: 10_000 })]);
});
async function helperPhone() { const c = await client(); await c.passwordLogin({ login: "raju-perm@mail.com", password: "raju-perm-pass", deviceName: "Helper phone" }); await c.syncNow(); return c; }

describe("customer management switched off: the phone's own save step", () => {
  it("refuses a new customer and an edit once known, records nothing, still sells on udhaar and takes payments, and opens again after a sync", async () => {
    const c = await helperPhone();
    await c.command(newCustomer("cust-before-01"), { opId: "op-before" });
    setDenied(OFF); await c.syncNow();
    expect(c.useShop.getState().denied).toEqual(OFF);
    const n = c.getCore()!.events.size;
    for (const d of [newCustomer("cust-after-001"), edit]) await expect(c.command(d)).rejects.toMatchObject({ code: "permission_denied" });
    expect(c.getCore()!.events.size).toBe(n);
    expect(c.getCore()!.book.customers.has("cust-after-001")).toBe(false);
    expect(c.getCore()!.book.customers.get(C)!.name).toBe("Raju Sharma");
    // a repeat of an operation that was already saved is answered as saved, not as refused
    expect((await c.command(newCustomer("cust-before-01"), { opId: "op-before" })).data).toMatchObject({ customerId: "cust-before-01" });
    // other work with an existing customer is untouched: 100 owed + 50 credit - 30 paid = 120 rupees
    await c.command({ k: "CREDIT_GIVEN", customerId: C, amountPaise: 5_000 });
    await c.command({ k: "PAYMENT", customerId: C, amountPaise: 3_000, pay: { method: "cash" } });
    expect(c.getCore()!.book.due.get(C)!.value).toBe(12_000);
    setDenied([]); await c.syncNow();
    await c.command(newCustomer("cust-after-001")); await c.command(edit);
    expect(c.getCore()!.book.customers.get(C)!.name).toBe("Rajesh Sharma");
  });

  it("stays refused after the app restarts offline", async () => {
    const c = await helperPhone(); setDenied(OFF); await c.syncNow();
    online = false; vi.resetModules();
    const c2 = await client(); await c2.boot();
    expect(c2.useShop.getState().phase).toBe("ready");
    await expect(c2.command(newCustomer("cust-after-001"))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(c2.command(edit)).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("an offline phone that does not know yet keeps the existing rule: saved here, refused by the shop computer, never in the shop's book", async () => {
    const c = await helperPhone(); online = false; setDenied(OFF);
    const e = await c.command(newCustomer("cust-offline-1"));
    online = true; await c.syncNow();
    expect(c.deliveryOf(e.id).d).toBe("rejected");
    expect(store.pull(store.auth(own.token), 0, 1000).events.some((x) => x.ev.id === e.id)).toBe(false);
    await expect(c.command(newCustomer("cust-offline-2"))).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("the server still decides on its own, and the owner is never restricted", () => {
    for (const data of [newCustomer("cust-x-000001"), edit]) {
      expect(allowed("helper", { data } as Ev, OFF)).toMatch(/switched off/);
      expect(allowed("owner", { data } as Ev, OFF)).toBeNull();
      expect(allowed("helper", { data } as Ev, [])).toBeNull();
    }
  });
});
