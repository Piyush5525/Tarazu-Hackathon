// The part of the service worker that sends while the app is closed (bundled into sw.js by frontend/scripts/gen-sw.mjs).
import { backgroundSend, SEND_TAG } from "./background";
type SyncEvent = Event & { tag: string; waitUntil(p: Promise<unknown>): void };
type Scope = { addEventListener(t: "sync", f: (e: SyncEvent) => void): void; clients: { matchAll(o: { type: "window"; includeUncontrolled: boolean }): Promise<unknown[]> } };
const sw = globalThis as unknown as Scope;
sw.addEventListener("sync", (e) => {
  if (e.tag !== SEND_TAG) return;
  e.waitUntil(sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then((l) => backgroundSend({ open: l.length > 0 })).then((r) => { if (r === "again") throw new Error("later"); }));
});
