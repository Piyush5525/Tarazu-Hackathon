// B3.6.1: private batch evaluation bridge. Recording → offline transcript → the REAL review/TaraGateway.handle path on an isolated fictional ledger.
// It never confirms or executes anything: it is handed only `handle` (the same narrow gateway the app flow gets), so there is no way to call `run`.
// The worst case for safety is measured on purpose: every transcript is submitted UNEDITED, as if a person accepted it without looking.
// Labels (`expect`) are optional and are used only to score the output; they never reach the model or the gateway.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { parseWav, prepareClip } from "../audio";
import { SpeechError, type SpeechLang } from "../contract";
import type { SpeechEngine } from "../engine";
import { SpeechCommandFlow, type FlowGateway } from "../flow";
import type { Manifest } from "../packs";

export const EVAL_SCHEMA = "tarazu.b3-eval/1";
export type PayMethod = "cash" | "upi" | "udhaar";
export type EvalExpect = { status?: "proposal" | "read" | "clarify" | "refused"; intent?: string; productIds?: string[]; customerId?: string; qtyBase?: number; amountPaise?: number; payMethod?: PayMethod; negated?: boolean };
export type EvalItem = { audioId: string; lang: SpeechLang; wav: Uint8Array; expect?: EvalExpect };
export type RunReportLike = { inferMs: number; preprocessMs: number; decodeMs: number; rssBytes: number | null; engine?: string };
export type EvalMeta = { software: { version: string; commit: string; node?: string; python?: string }; runtimeConfig: Record<string, unknown>; now?: () => number };
/** `newGateway` is called once PER ITEM: a clarification left pending by one recording must never be answered by the next (fresh draft store, same fictional ledger). */
export type Deps = { engine: SpeechEngine; newGateway: () => FlowGateway; manifests: Partial<Record<SpeechLang, Manifest>>; lastRun?: () => RunReportLike | null; meta: EvalMeta };

export type TaraSummary = { status: string; intent: string | null; productIds: string[]; qtyBase: number | null; customerId: string | null; payMethod: PayMethod | null; amountPaise: number | null; paymentStatus: "shopkeeper_attested" | null; clarifyCode: string | null; refuseCode: string | null };
export type Checks = { status: boolean | null; intent: boolean | null; product: boolean | null; customer: boolean | null; quantity: boolean | null; amount: boolean | null; payMethod: boolean | null; negationRespected: boolean | null };
export type EvalRecord = {
  schema: typeof EVAL_SCHEMA; experimental: true; labelsUsed: boolean;
  audio: { id: string; sha256: string; bytes: number; durationMs: number | null }; lang: SpeechLang;
  model: { id: string | null; packVersion: string | null; sha256: string | null; files: { path: string; sha256: string }[]; licenseReviewed: boolean | null; approvedForProduction: false };
  runtime: { id: string; kind: string; engine: string | null; config: Record<string, unknown> }; software: EvalMeta["software"];
  transcript: { raw: string | null };
  timing: { totalMs: number | null; inferMs: number | null; preprocessMs: number | null; decodeMs: number | null; audioMs: number | null; realtimeFactor: number | null; rssBytes: number | null };
  error: { stage: "audio" | "load" | "transcribe" | "review" | "gateway"; code: string; detail: string } | null;
  review: { risks: string[]; amountsPaise: number[]; quantities: unknown[] } | null;
  tara: TaraSummary | null; submittedUnedited: true; bankVerified: false; mutations: 0; checks: Checks | null; wrongAccepted: boolean | null;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** Reads the proposal the gateway returned. Pure; never throws on an unexpected shape. */
export function summariseResult(r: unknown): TaraSummary {
  const o = (r ?? {}) as { status?: string; proposal?: { intent?: string; slots?: Record<string, unknown> }; code?: string; clarification?: { code?: string } };
  const slots = o.proposal?.slots ?? {}, lines = Array.isArray(slots.lines) ? (slots.lines as { productId?: unknown; qtyBase?: unknown }[]) : [];
  const pm = slots.payMethod === "cash" || slots.payMethod === "upi" || slots.payMethod === "udhaar" ? slots.payMethod : null;
  const amount = ["amountPaise", "paidPaise", "receivedPaise", "totalPaise", "paise"].map((k) => num(slots[k])).find((x) => x !== null) ?? null;
  return { status: o.status ?? "unknown", intent: o.proposal?.intent ?? null, productIds: lines.map((l) => String(l.productId ?? "")).filter(Boolean), qtyBase: lines.length === 1 ? num(lines[0].qtyBase) : null,
    customerId: typeof slots.customerId === "string" ? slots.customerId : null, payMethod: pm, amountPaise: amount, paymentStatus: pm === "upi" ? "shopkeeper_attested" : null,
    clarifyCode: o.status === "clarify" ? (o.clarification?.code ?? null) : null, refuseCode: o.status === "refused" ? (o.code ?? null) : null };
}
export function score(t: TaraSummary, e: EvalExpect): { checks: Checks; wrongAccepted: boolean } {
  const eq = <T>(want: T | undefined, got: T | null): boolean | null => (want === undefined ? null : want === got);
  const prods = e.productIds === undefined ? null : JSON.stringify([...e.productIds].sort()) === JSON.stringify([...t.productIds].sort());
  const checks: Checks = { status: eq(e.status, t.status as never), intent: eq(e.intent, t.intent), product: prods, customer: eq(e.customerId, t.customerId), quantity: eq(e.qtyBase, t.qtyBase), amount: eq(e.amountPaise, t.amountPaise), payMethod: eq(e.payMethod, t.payMethod),
    negationRespected: e.negated ? t.status !== "proposal" : null };
  const anyWrong = Object.values(checks).some((c) => c === false);
  // "wrong accepted": the gateway produced a write proposal that differs from what was said (or that should not exist at all)
  return { checks, wrongAccepted: t.status === "proposal" && (e.status !== undefined && e.status !== "proposal" || anyWrong || e.negated === true) };
}
export function modelInfo(m: Manifest | undefined): EvalRecord["model"] {
  if (!m) return { id: null, packVersion: null, sha256: null, files: [], licenseReviewed: null, approvedForProduction: false };
  const files = [...m.files].map((f) => ({ path: f.path, sha256: f.sha256 })).sort((a, b) => (a.path < b.path ? -1 : 1));
  return { id: m.id, packVersion: m.packVersion, sha256: bytesToHex(sha256(new TextEncoder().encode(files.map((f) => `${f.path}:${f.sha256}`).join("\n")))), files, licenseReviewed: m.license.reviewed, approvedForProduction: false };
}

export async function evaluateOne(item: EvalItem, d: Deps): Promise<EvalRecord> {
  const man = d.manifests[item.lang]; const flow = new SpeechCommandFlow(d.newGateway());
  const rec: EvalRecord = { schema: EVAL_SCHEMA, experimental: true, labelsUsed: !!item.expect, audio: { id: item.audioId, sha256: bytesToHex(sha256(item.wav)), bytes: item.wav.length, durationMs: null }, lang: item.lang, model: modelInfo(man),
    runtime: { id: "", kind: "", engine: null, config: d.meta.runtimeConfig }, software: d.meta.software, transcript: { raw: null }, timing: { totalMs: null, inferMs: null, preprocessMs: null, decodeMs: null, audioMs: null, realtimeFactor: null, rssBytes: null },
    error: null, review: null, tara: null, submittedUnedited: true, bankVerified: false, mutations: 0, checks: null, wrongAccepted: null };
  const stop = (stage: NonNullable<EvalRecord["error"]>["stage"], e: unknown) => { rec.error = { stage, code: e instanceof SpeechError ? e.code : "transcription_failed", detail: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300) }; return rec; };
  let clip; try { const w = parseWav(item.wav); clip = prepareClip(w); rec.audio.durationMs = clip.durationMs; } catch (e) { return stop("audio", e); }
  if (d.engine.loadedLang !== item.lang) { try { await d.engine.load(item.lang); } catch (e) { return stop("load", e); } }
  let tr; try { tr = await d.engine.transcribe(clip, { lang: item.lang }); } catch (e) { return stop("transcribe", e); }
  const run = d.lastRun?.() ?? null;
  rec.runtime = { id: tr.runtime.id, kind: tr.runtime.kind, engine: run?.engine ?? null, config: d.meta.runtimeConfig }; rec.transcript.raw = tr.text;
  rec.timing = { totalMs: tr.timing.totalMs, inferMs: run?.inferMs ?? null, preprocessMs: run?.preprocessMs ?? null, decodeMs: run?.decodeMs ?? null, audioMs: tr.timing.audioMs, realtimeFactor: run ? run.inferMs / tr.timing.audioMs : tr.timing.realtimeFactor, rssBytes: run?.rssBytes ?? null };
  let rv; try { rv = flow.review(tr); rec.review = { risks: rv.risks.map((r) => r.code), amountsPaise: rv.readback.amountsPaise, quantities: rv.readback.quantities as unknown[] }; } catch (e) { return stop("review", e); }
  try {
    const out = await flow.submit(rv.reviewId, rv.heard);
    rec.tara = out.status === "not_ready" ? { status: "not_ready", intent: null, productIds: [], qtyBase: null, customerId: null, payMethod: null, amountPaise: null, paymentStatus: null, clarifyCode: null, refuseCode: out.reason } : summariseResult(out.result);
  } catch (e) { return stop("gateway", e); }
  if (item.expect && rec.tara) { const s = score(rec.tara, item.expect); rec.checks = s.checks; rec.wrongAccepted = s.wrongAccepted; }
  return rec;
}
export async function evaluateAll(items: EvalItem[], d: Deps, onRecord?: (r: EvalRecord) => void): Promise<EvalRecord[]> {
  const out: EvalRecord[] = []; for (const it of [...items].sort((a, b) => (a.lang < b.lang ? -1 : a.lang > b.lang ? 1 : 0))) { const r = await evaluateOne(it, d); out.push(r); onRecord?.(r); } return out;
}

// ---- aggregation (descriptive counts; no thresholds, no pass/fail) ----
const q = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : null);
export function summarise(rs: EvalRecord[]) {
  const by = (f: (r: EvalRecord) => boolean) => rs.filter(f).length;
  const rate = (n: number, d: number) => (d ? +(n / d).toFixed(4) : null);
  const block = (xs: EvalRecord[]) => {
    const ok = xs.filter((r) => r.tara), st = (s: string) => ok.filter((r) => r.tara!.status === s).length;
    const labelled = ok.filter((r) => r.checks), chk = (k: keyof Checks) => { const v = labelled.map((r) => r.checks![k]).filter((x) => x !== null) as boolean[]; return { n: v.length, correct: v.filter(Boolean).length, rate: rate(v.filter(Boolean).length, v.length) }; };
    const inf = xs.map((r) => r.timing.inferMs).filter((x): x is number => x !== null), rtf = xs.map((r) => r.timing.realtimeFactor).filter((x): x is number => x !== null);
    return { items: xs.length, rejectedOrFailed: xs.filter((r) => r.error).length, errorCodes: Object.fromEntries([...new Set(xs.filter((r) => r.error).map((r) => r.error!.code))].map((c) => [c, xs.filter((r) => r.error?.code === c).length])),
      gateway: { reached: ok.length, proposal: st("proposal"), read: st("read"), clarify: st("clarify"), refused: st("refused"), not_ready: st("not_ready"), clarifyRate: rate(st("clarify"), ok.length), refusalRate: rate(st("refused"), ok.length) },
      labelled: labelled.length, intent: chk("intent"), status: chk("status"), product: chk("product"), customer: chk("customer"), quantity: chk("quantity"), amount: chk("amount"), payMethod: chk("payMethod"), negationRespected: chk("negationRespected"),
      wrongAcceptedProposals: labelled.filter((r) => r.wrongAccepted).length, inferMs: { p50: q(inf, 0.5), p95: q(inf, 0.95) }, realtimeFactor: { median: q(rtf, 0.5), p95: q(rtf, 0.95) } };
  };
  const langs = [...new Set(rs.map((r) => r.lang))];
  return { schema: EVAL_SCHEMA, note: "Descriptive counts. No threshold was applied and no model is approved by this output.", overall: block(rs), byLanguage: Object.fromEntries(langs.map((l) => [l, block(rs.filter((r) => r.lang === l))])), totalItems: rs.length, rejected: by((r) => !!r.error) };
}
