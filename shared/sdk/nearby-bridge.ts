// The non-visual contract between the frontend/native shell and the sync engine. The native module (native/android/tarazu-nearby) implements
// `NearbyPlugin`; `linkFromPlugin` turns one connected endpoint into the `Link` that runSession() needs. A frontend developer calls
// `nearbySync()` and shows the returned progress however they like; nothing here draws anything.
import type { DeviceCore } from "../core/ledger/device";
import type { Directory } from "../core/sync/nearby";
import { runSession, type Link, type SessionOptions, type SessionResult } from "../core/sync/session";

export type PluginListenerHandle = { remove(): Promise<void> };
export interface NearbyPlugin {
  requestNearbyPermissions(): Promise<{ granted: boolean }>;
  /** start advertising and discovering; `shopTag` is a short non-secret hash of the shop id, `deviceId` is this phone's id */
  start(o: { deviceId: string; shopTag: string }): Promise<void>;
  stop(): Promise<void>;
  send(o: { endpointId: string; data: string /* base64 */ }): Promise<void>;
  disconnect(o: { endpointId: string }): Promise<void>;
  addListener(ev: "peerFound", cb: (e: { endpointId: string; deviceId: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "peerLost" | "connected" | "disconnected", cb: (e: { endpointId: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "connectFailed", cb: (e: { endpointId: string; code: number }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "connectionInitiated", cb: (e: { endpointId: string; deviceId: string; authToken: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "data", cb: (e: { endpointId: string; data: string }) => void): Promise<PluginListenerHandle>;
}

const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** One connected endpoint as a byte link. Listeners are removed when the link closes. */
export async function linkFromPlugin(p: NearbyPlugin, endpointId: string): Promise<Link> {
  const dataCbs: ((b: Uint8Array) => void)[] = [], closeCbs: (() => void)[] = [];
  const hs: PluginListenerHandle[] = [];
  let closed = false;
  const shut = () => { if (closed) return; closed = true; hs.forEach((h) => void h.remove()); closeCbs.forEach((f) => f()); };
  hs.push(await p.addListener("data", (e) => { if (e.endpointId === endpointId) { const u = unb64(e.data); dataCbs.forEach((f) => f(u)); } }));
  hs.push(await p.addListener("disconnected", (e) => { if (e.endpointId === endpointId) shut(); }));
  return {
    send: (b) => { void p.send({ endpointId, data: b64(b) }).catch(shut); },
    onData: (f) => dataCbs.push(f), onClose: (f) => closeCbs.push(f),
    close: () => { void p.disconnect({ endpointId }); shut(); },
  };
}

export type NearbyProgress = { stage: "permissions" | "searching" | "found" | "connecting" | "syncing" | "done" | "failed"; detail?: string; peerDeviceId?: string };
/** Find the first authorised phone of this shop, sync with it, and return the result. Does not retry by itself; call again (it resumes). */
export async function nearbySync(p: NearbyPlugin, o: {
  core: DeviceCore; shopId: string; shopTag: string; identity: { seed: string; pub: string }; directory: Directory; timeoutMs?: number;
  onProgress?: (e: NearbyProgress) => void; session?: Partial<SessionOptions>;
}): Promise<SessionResult> {
  const say = o.onProgress ?? (() => {});
  say({ stage: "permissions" });
  if (!(await p.requestNearbyPermissions()).granted) { say({ stage: "failed", detail: "permission denied" }); throw new Error("nearby permissions were not granted"); }
  const dir = new Map(o.directory.devices.map((d) => [d.deviceId, d]));
  const handles: PluginListenerHandle[] = [];
  try {
    const endpoint = new Promise<{ endpointId: string; deviceId: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("no authorised phone found nearby")), o.timeoutMs ?? 30_000);
      void p.addListener("connected", (e) => { clearTimeout(t); resolve({ endpointId: e.endpointId, deviceId: peers.get(e.endpointId) ?? "" }); }).then((h) => handles.push(h));
    });
    const peers = new Map<string, string>();
    handles.push(await p.addListener("peerFound", (e) => { const d = dir.get(e.deviceId); if (d && !d.revoked) { peers.set(e.endpointId, e.deviceId); say({ stage: "found", peerDeviceId: e.deviceId }); } }));
    handles.push(await p.addListener("connectionInitiated", (e) => { peers.set(e.endpointId, e.deviceId); say({ stage: "connecting", peerDeviceId: e.deviceId }); }));
    say({ stage: "searching" });
    await p.start({ deviceId: o.core.ident.deviceId, shopTag: o.shopTag });
    const ep = await endpoint;
    const link = await linkFromPlugin(p, ep.endpointId);
    say({ stage: "syncing", peerDeviceId: ep.deviceId });
    const r = await runSession({ core: o.core, shopId: o.shopId, identity: o.identity, directory: o.directory, link, initiator: o.core.ident.deviceId < ep.deviceId, ...o.session });
    say({ stage: r.complete ? "done" : "failed", detail: r.error });
    return r;
  } finally { handles.forEach((h) => void h.remove()); await p.stop().catch(() => {}); }
}
export const shopTagOf = async (shopId: string) => { const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("tarazu-shop|" + shopId))); return Array.from(d.slice(0, 6), (x) => x.toString(16).padStart(2, "0")).join(""); };
