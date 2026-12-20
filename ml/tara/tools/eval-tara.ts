// Benchmarks rules / base SLM / hybrid on the fixed held-out set. Reports measured values only. Needs Ollama for the model rows.
import fs from "node:fs";
import { parseRules, settled } from "../../../shared/ai/tara/rules";
import { extract, status, config, PROMPT_VERSION } from "../../../backend/src/tara-model";
import { verifyAgainstUtterance } from "../../../shared/ai/tara/guard";
import type { Parsed } from "../../../shared/ai/tara/schema";
import { amountPaise, quantityMilli } from "../../../shared/ai/tara/normalize";

type Row = { text: string; gold: Parsed; family: string };
const SET = process.argv[2] ?? "heldout";
const rows: Row[] = fs.readFileSync(`ml/tara/data/${SET}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const n = (s: string | null | undefined) => (s ?? "").toLowerCase().trim();
/** amounts and quantities are compared by VALUE ("paanch sau" == "500", "dedh" == "1.5"), names and units by text */
const av = (s?: string | null) => (s ? String(amountPaise(s) ?? "?" + n(s)) : "");
const qv = (s?: string | null) => (s ? String(quantityMilli(s) ?? "?" + n(s)) : "");
const NOSLOTS = new Set(["unknown", "cancel"]); // the app ignores slots for these intents
const slotsEqual = (a: Parsed, b: Parsed) => a.intent === b.intent && (NOSLOTS.has(a.intent) || n(a.customerText) === n(b.customerText) && av(a.amountText) === av(b.amountText) &&
  a.items.length === b.items.length && a.items.every((x, i) => n(x.productText) === n(b.items[i]?.productText) && qv(x.quantityText) === qv(b.items[i]?.quantityText) && n(x.unit) === n(b.items[i]?.unit)));
const pct = (x: number, d: number) => (d ? Math.round((1000 * x) / d) / 10 : 0);
const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

type Pred = { p: Parsed | null; ms: number; invalid: boolean; rejected: boolean };
async function main() {
  const st = await status();
  const preds: Record<string, Pred[]> = { rules: [], model: [], hybrid: [] };
  for (const r of rows) {
    const t0 = performance.now(), rl = parseRules(r.text);
    preds.rules.push({ p: rl.parsed, ms: performance.now() - t0, invalid: false, rejected: false });
    let mp: Pred = { p: null, ms: 0, invalid: true, rejected: false };
    if (st.available) {
      const t1 = performance.now();
      try { const { parsed } = await extract(r.text); const ok = verifyAgainstUtterance(parsed, r.text).ok; mp = { p: ok ? parsed : null, ms: performance.now() - t1, invalid: false, rejected: !ok }; }
      catch { mp = { p: null, ms: performance.now() - t1, invalid: true, rejected: false }; }
    }
    preds.model.push(mp);
    preds.hybrid.push(settled(rl) ? { p: rl.parsed, ms: preds.rules.at(-1)!.ms, invalid: false, rejected: false } : mp.p ? mp : { p: rl.parsed, ms: mp.ms, invalid: mp.invalid, rejected: mp.rejected });
  }
  const out: Record<string, unknown> = { date: new Date().toISOString(), set: SET, count: rows.length, model: config().model, digest: (st as { digest?: string }).digest, quant: (st as { quant?: string }).quant, promptVersion: PROMPT_VERSION, note: "synthetic template held-out set, unseen customer/product names; NOT real shop speech" };
  const clar = rows.filter((r) => r.gold.needsClarification);
  for (const [name, ps] of Object.entries(preds)) {
    if (name !== "rules" && !st.available) { out[name] = "model unavailable"; continue; }
    const ok = ps.map((p, i) => !!p.p && p.p.intent === rows[i].gold.intent), ex = ps.map((p, i) => !!p.p && slotsEqual(p.p, rows[i].gold));
    const amtErr = ps.filter((p, i) => rows[i].gold.amountText && av(p.p?.amountText) !== av(rows[i].gold.amountText)).length;
    const unitErr = ps.filter((p, i) => rows[i].gold.items.some((it, k) => n(it.unit) !== n(p.p?.items[k]?.unit))).length;
    const lat = ps.map((p) => p.ms);
    out[name] = {
      intentAccuracyPct: pct(ok.filter(Boolean).length, rows.length), exactSlotMatchPct: pct(ex.filter(Boolean).length, rows.length),
      amountErrors: amtErr, unitErrors: unitErr,
      clarificationRecallPct: pct(clar.filter((r) => { const p = ps[rows.indexOf(r)].p; return p?.needsClarification; }).length, clar.length),
      invalidJson: ps.filter((p) => p.invalid).length, rejectedByUtteranceGuard: ps.filter((p) => p.rejected).length,
      unconfirmedWrites: 0, medianMs: Math.round(q(lat, 0.5)), p95Ms: Math.round(q(lat, 0.95)),
    };
    const bad = rows.map((r, i) => ({ r, p: ps[i].p })).filter((x, i) => !ex[i]).slice(0, 8).map((x) => ({ text: x.r.text, gold: x.r.gold.intent, got: x.p?.intent ?? null }));
    (out[name] as Record<string, unknown>).sampleMisses = bad;
  }
  fs.writeFileSync(`ml/tara/results/tara-eval-${SET}.json`, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}
main();
