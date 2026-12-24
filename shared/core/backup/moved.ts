// When the shop moves to a new main phone, the book there is the backup: complete up to some entry (`base`), but without what came later.
// Every helper's phone then does two things: it sends its own later entries once more, and it gives back other people's later entries that
// only it still has. Nothing is taken off the helper's phone. Used by the internet connection and by the direct link alike.
import { getMeta, putMeta, type RetailDb } from "../ledger/db";
import type { Ev } from "../ledger/types";

/** Said by the main phone. `head`: the last entry of THIS helper's phone that the main phone has. */
export type Moved = { gen: number; base: number; head: number };
export const genOf = async (db: RetailDb) => (await getMeta<number>(db, "gen")) ?? 1;
export const readMoved = (x: { gen?: unknown; base?: unknown; head?: unknown } | null | undefined): Moved | null => {
  const ok = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
  return x && ok(x.gen) && x.gen > 1 && ok(x.base) && ok(x.head) ? { gen: x.gen, base: x.base, head: x.head } : null;
};
/** Call inside one transaction on events, meta and mailOut. false = nothing new. */
export async function followMove(db: RetailDb, me: string, m: Moved): Promise<boolean> {
  if (m.gen <= (await genOf(db))) return false;
  await db.events.where("deviceId").equals(me).filter((r) => r.seq > m.head).modify((r) => { r.delivery = "local"; delete r.mail; delete r.sentAt; delete r.cursor; delete r.why; });
  // numbers above `base` were given out by the old main phone; the new one gives the same numbers to other entries
  const mine = await db.events.filter((r) => r.deviceId !== me && (r.cursor ?? 0) > m.base).toArray();
  const waiting = (await getMeta<Ev[]>(db, "giveBack")) ?? [], ids = new Set(waiting.map((e) => e.id));
  await putMeta(db, "giveBack", [...waiting, ...mine.filter((r) => !ids.has(r.id)).map((r) => r.ev)]);
  await putMeta(db, "cursor", Math.min((await getMeta<number>(db, "cursor")) ?? 0, m.base));
  await putMeta(db, "gen", m.gen);
  return true;
}
/** Groups small enough for one letter. */
export function inParts(events: Ev[], count = 100, bytes = 150_000): Ev[][] {
  const out: Ev[][] = []; let part: Ev[] = [], size = 0;
  for (const e of events) { const n = JSON.stringify(e).length; if (part.length && (part.length >= count || size + n > bytes)) { out.push(part); part = []; size = 0; } part.push(e); size += n; }
  if (part.length) out.push(part); return out;
}
