// Sending while the app is closed. Chrome on Android wakes the service worker once the internet is back, if the app asked for it before it was
// left; this then runs the very same exchange as the open app. Other browsers have no such thing, and Chrome decides when (or whether) it
// happens, so nothing may depend on it: opening the app always does the same work.
import Dexie from "dexie";
import { getMeta, RetailDb } from "../ledger/db";
import { remoteCfg, remoteRun, type RemoteCtx } from "./remote";

export const SEND_TAG = "tarazu-send";
/** Is anything on this phone waiting for the relay? */
export async function waiting(db: RetailDb): Promise<boolean> {
  const cfg = await remoteCfg(db); if (!cfg || cfg.status !== "active" || !(await getMeta(db, "creds"))) return false;
  if (await db.mailOut.where("state").equals("new").count()) return true;
  return cfg.role === "helper" && await db.events.where("delivery").equals("local").filter((r) => !r.sentAt).count() > 0;
}
/** One round. "again" asks the browser to try later. `open`: a page of the app is alive and does this itself. */
export async function backgroundSend(o: { open: boolean; name?: string; fetch?: typeof fetch; lock?: RemoteCtx["lock"] }): Promise<"nothing" | "sent" | "again"> {
  const name = o.name ?? "tarazu-retail-v1"; if (!(await Dexie.exists(name))) return "nothing";
  const db = new RetailDb(name), L = typeof navigator !== "undefined" ? navigator.locks : undefined;
  const lock = <T,>(n: string, fn: () => Promise<T>): Promise<T> => o.lock ? o.lock(fn) : L ? (L.request(n, fn) as Promise<T>) : fn();
  try {
    if (!(await waiting(db))) return "nothing";
    if (o.open) return "again"; // two copies of the shop in memory would not hear of each other
    // the same two locks, in the same order, as the app
    const run = () => remoteRun({ db, fetch: o.fetch, lock: (fn) => lock("tarazu-write", fn) });
    await (o.lock ? run() : lock("tarazu-remote", run));
    return await waiting(db) ? "again" : "sent";
  } finally { db.close(); }
}
