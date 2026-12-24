// Everything that comes in is checked here before it touches the database.
import { LIMITS, type Mail } from "../../../shared/core/sync/relay-api";
import { Refuse } from "./env";

export const isKey = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
export const isRoom = (x: unknown): x is string => typeof x === "string" && /^r_[0-9a-f]{32}$/.test(x);
export const isId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(x);
export const isLookup = (x: unknown): x is string => typeof x === "string" && /^[A-Z2-9]{4}$/.test(x);

export const isHash = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
export const isHolder = (x: unknown): x is string => typeof x === "string" && /^h_[0-9a-f]{32}$/.test(x);
/** locked content: a 24-byte number used once, then the content. The relay can check only its alphabet. */
export const isSealed = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{48}\.[A-Za-z0-9_-]{16,}$/.test(x);

export function need<T>(ok: (x: unknown) => x is T, x: unknown): T { if (!ok(x)) throw new Refuse(400, "bad_input"); return x; }

export function ids(x: unknown): string[] {
  if (!Array.isArray(x) || !x.length || x.length > LIMITS.ids || !x.every(isId)) throw new Refuse(400, "bad_input");
  return [...new Set(x)];
}
/** A letter must be sent by the phone that signed the request. The body is sealed: only its size and alphabet can be checked. */
export function mail(x: unknown, from: string): Mail {
  const m = x as Partial<Mail> | null;
  if (!m || typeof m !== "object" || !isId(m.id) || !isKey(m.to) || m.from !== from || typeof m.sig !== "string" || !/^[0-9a-f]{128}$/.test(m.sig)) throw new Refuse(400, "bad_mail");
  if (typeof m.body !== "string" || !/^[0-9a-f]{64}\.[0-9a-f]{48}\.[A-Za-z0-9_-]+$/.test(m.body)) throw new Refuse(400, "bad_mail");
  if (m.body.length > LIMITS.mailBytes) throw new Refuse(413, "too_big");
  return { id: m.id, from, to: m.to, body: m.body, sig: m.sig };
}
export function json(text: string): Record<string, unknown> {
  if (!text) return {};
  let j: unknown; try { j = JSON.parse(text); } catch { throw new Refuse(400, "bad_json"); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Refuse(400, "bad_json");
  return j as Record<string, unknown>;
}
/** Read at most the allowed size, whatever the length header claims. */
export async function readBody(req: Request): Promise<string> {
  if (Number(req.headers.get("content-length") ?? 0) > LIMITS.requestBytes) throw new Refuse(413, "too_big");
  if (!req.body) return "";
  const reader = req.body.getReader(), parts: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > LIMITS.requestBytes) { await reader.cancel(); throw new Refuse(413, "too_big"); } parts.push(value); }
  const all = new Uint8Array(n); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  return new TextDecoder().decode(all);
}
