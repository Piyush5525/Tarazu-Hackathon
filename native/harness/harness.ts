// Technical test harness for two Android phones. NOT the Tarazu app and NOT the production frontend: a bare page that drives the same
// engine (DeviceCore, signed events, cloud API, nearby session) so each test scenario can be run and its result read off the screen.
import { DeviceCore } from "../../shared/core/ledger/device";
import { fingerprint, project } from "../../shared/core/ledger/project";
import { signEvent, newIdentity, type Identity } from "../../shared/core/sync/crypto";
import { TarazuApi, type Creds } from "../../shared/sdk/tarazu-api";
import { nearbySync, shopTagOf, type NearbyPlugin } from "../../shared/sdk/nearby-bridge";
import { syncOnce, type Local, type Transport, TransportError } from "../../shared/core/ledger/syncer";
import { ApiFailure } from "../../shared/sdk/tarazu-api";
import { acceptFromPeer, type Directory } from "../../shared/core/sync/nearby";
import type { Ev, EventData } from "../../shared/core/ledger/types";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const logEl = $("log");
const log = (m: string) => { const t = new Date().toLocaleTimeString(); logEl.textContent = `${t}  ${m}\n` + logEl.textContent; };
const KEY = "tarazu-harness-v1";
type Saved = { creds: Creds; base: string; id: Identity; events: Ev[]; cursor: number; synced: string[]; directory?: Directory };
let S: Saved | null = JSON.parse(localStorage.getItem(KEY) ?? "null");
let core: DeviceCore | null = null, api: TarazuApi | null = null;
const save = () => { if (S && core) { S.events = [...core.events.values()]; localStorage.setItem(KEY, JSON.stringify(S)); } };
const plugin = (): NearbyPlugin | null => ((window as unknown as { Capacitor?: { Plugins?: { TarazuNearby?: NearbyPlugin } } }).Capacitor?.Plugins?.TarazuNearby) ?? null;

function boot() {
  if (!S) return render();
  core = new DeviceCore({ deviceId: S.creds.deviceId, deviceName: S.creds.deviceName, actorId: S.creds.memberId, actorName: S.creds.memberName, role: S.creds.role });
  core.ingest(S.events); api = new TarazuApi(S.base, S.creds.token); render();
}
function render() {
  $("who").textContent = S ? `${S.creds.memberName} (${S.creds.role}) on ${S.creds.deviceName}, shop ${S.creds.shopName}` : "not paired";
  if (!core) { $("book").textContent = ""; return; }
  const b = project(core.events.values());
  $("book").textContent = `events ${core.events.size}  open conflicts ${b.conflicts.filter((c) => c.open).length}\n` +
    [...b.stock].map(([k, v]) => `stock ${k} = ${v.value}${v.disputed ? "  (DISPUTED)" : ""}`).join("\n") + "\n" +
    [...b.due].map(([k, v]) => `due ${k} = ${(v.value / 100).toFixed(2)}${v.disputed ? "  (DISPUTED)" : ""}`).join("\n") + `\nfingerprint ${fingerprint(b).length} / ${hash(fingerprint(b))}`;
}
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(16); };
const need = () => { if (!core || !S) throw new Error("pair first"); return { core, S }; };
const make = (d: EventData) => { const { core: c, S: s } = need(); const e = c.create(d); const sg = signEvent(e, s.id.seed); c.events.set(e.id, sg); save(); render(); log(`saved ${d.k} (seq ${sg.seq}) on this phone only`); return sg; };

const act: Record<string, () => Promise<void> | void> = {
  async pairOwner() { const base = (<HTMLInputElement>$("base")).value.trim(); const a = new TarazuApi(base); const c = await a.createShop({ shopName: (<HTMLInputElement>$("shop")).value || "Test Shop", ownerName: "Owner", deviceName: "Owner phone" }); await finishPair(base, c); },
  async pairHelper() { const base = (<HTMLInputElement>$("base")).value.trim(); const a = new TarazuApi(base); const c = await a.login({ login: (<HTMLInputElement>$("code")).value.split("/")[0], password: (<HTMLInputElement>$("code")).value.split("/")[1] ?? "", deviceName: "Helper phone" }); await finishPair(base, c); },
  async invite() { await need(); await api!.addHelper({ name: "Helper", login: "helper@test.com", password: "helper-pass" }); log("helper account made: log in as helper@test.com/helper-pass (type it in the code box)"); },
  async seedCatalog() {
    make({ k: "PRODUCT_SAVED", productId: "prod-maggi", name: "Maggi", aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 10, isNew: true, openingBase: 100 });
    make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  },
  sell() { make({ k: "SALE", lines: [{ productId: "prod-maggi", qtyBase: 1, ratePaise: 1000, rateBase: 1, linePaise: 1000 }], totalPaise: 1000, paidPaise: 1000 }); },
  payment() { make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 20000 }); },
  count40() { make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 40 }); },
  count60() { make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 60 }); },
  balance1000() { make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 100000 }); },
  balance500() { make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 50000 }); },
  async cloudSync() {
    const { core: c, S: s } = need(); const a = api!;
    const tr: Transport = {
      async push(events) { try { return await a.push(events); } catch (e) { throw wrap(e); } },
      async pull(after, limit) { try { return await a.pull(after, limit); } catch (e) { throw wrap(e); } },
    };
    const synced = new Set(s.synced);
    const local: Local = {
      async outbox(n) { return [...c.events.values()].filter((e) => e.deviceId === s.creds.deviceId && !synced.has(e.id)).sort((x, y) => x.seq - y.seq).slice(0, n); },
      async markAcks(acks) { for (const k of acks) if (k.status === "accepted" || k.status === "duplicate") synced.add(k.id); s.synced = [...synced]; },
      async applyPage(items, next) { const n = c.ingest(items.map((i) => i.ev)); s.cursor = next; return n; },
      async cursor() { return s.cursor; },
    };
    const r = await syncOnce(local, tr); save(); render(); log(`cloud sync: ${JSON.stringify(r)}`);
  },
  async nearby() {
    const { core: c, S: s } = need(); const p = plugin(); if (!p) return log("no native TarazuNearby plugin here: run this page inside the Android shell");
    const dir = s.directory ?? (s.directory = (await api!.directory()) as unknown as Directory);
    const r = await nearbySync(p, { core: c, shopId: s.creds.shopId, shopTag: await shopTagOf(s.creds.shopId), identity: s.id, directory: dir, onProgress: (e) => log(`nearby: ${e.stage}${e.detail ? " " + e.detail : ""}`) });
    save(); render(); log(`nearby result: complete=${r.complete} sent=${r.sentEvents} new=${r.receivedNew} rejected=${r.rejected.length} bytesOut=${r.bytesOut} bytesIn=${r.bytesIn} ${r.error ?? ""}`);
    if (r.relayHeld.length) log(`holding ${r.relayHeld.length} entries from the other phone to upload when online`);
  },
  async relayUpload() {
    const { core: c, S: s } = need(); const mine = [...c.events.values()].filter((e) => e.deviceId !== s.creds.deviceId);
    if (!mine.length) return log("nothing from other phones to relay");
    const r = await api!.relayPush(mine.map((ev) => ({ ev, hops: 1 })));
    log(`relay upload: ${r.acks.map((k) => k.status).join(",")}`);
  },
  async watch() { const { S: s } = need(); api!.watch(s.cursor, (cur) => { log(`LIVE notice: shop cursor ${cur}`); void act.cloudSync(); }, { onState: (st) => log("live channel: " + st) }); },
  async me() { log(JSON.stringify(await api!.me())); },
  reset() { localStorage.removeItem(KEY); location.reload(); },
};
const wrap = (e: unknown) => e instanceof ApiFailure ? (e.status === 0 ? new TransportError("network") : new TransportError("http", e.status, e.code)) : e;
async function finishPair(base: string, creds: Creds) {
  const id = newIdentity(); const a = new TarazuApi(base, creds.token); await a.registerKey(id.pub);
  S = { creds, base, id, events: [], cursor: 0, synced: [] }; localStorage.setItem(KEY, JSON.stringify(S)); boot(); log("paired and key registered");
}
document.querySelectorAll<HTMLButtonElement>("button[data-a]").forEach((b) => b.addEventListener("click", () => { Promise.resolve(act[b.dataset.a!]()).catch((e) => log("ERROR " + (e instanceof Error ? e.message : String(e)))); }));
void acceptFromPeer;
boot();
