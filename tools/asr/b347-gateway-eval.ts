// B3.4.7 blind financial validation harness. Passes the supplied texts UNCHANGED through the real TypeScript pipeline on a fresh fictional shop per case.
//   npx tsx tools/asr/b347-gateway-eval.ts --request <dir with cases.jsonl, fixture.json, request_provenance.json> --expect-cases-sha <sha> --expect-fixture-sha <sha> --out <dir> [--request-zip-sha <sha>] [--command "<how invoked>"]
// intended_text_reference: TaraGateway.handle(text). asr_transcript: SpeechCommandFlow.review (existing transcript quality checks, supplied duration) then, if accepted, SpeechCommandFlow.submit(unedited).
// Previews are requested only for write proposals and never confirmed. No expected labels are read (none are supplied).
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { TaraGateway } from "../../shared/ai/tara/b2/gateway";
import { SpeechCommandFlow } from "../../shared/ai/speech/flow";
import { SpeechError, type TranscriptResult } from "../../shared/ai/speech/contract";
import { clock } from "../../tests/shop/harness";
import { b347Shop, SUBSTITUTIONS, type Fixture } from "./b347-fixture";

const arg = (k: string) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : undefined; };
const git = (...a: string[]) => { try { return execFileSync("git", a, { cwd: path.resolve(import.meta.dirname, "../..") }).toString().trim(); } catch { return "unknown"; } };
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
type Case = { case_id: string; source: "intended_text_reference" | "asr_transcript"; model: string | null; language: string; text: string; duration_seconds: number | null; classifier_intent: unknown; hotwords_enabled: boolean };
const LANG: Record<string, TranscriptResult["lang"]> = { hi: "hi", bn: "bn", "en-IN": "en", en: "en", hinglish: "hinglish" };
type Clar = { code: string; question?: { en?: string }; params?: unknown };
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? +s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)].toFixed(3) : null; };

async function main() {
  const dir = arg("request"), out = arg("out"); if (!dir || !out) { console.error("--request and --out are required"); process.exit(2); }
  const casesRaw = fs.readFileSync(path.join(dir, "cases.jsonl")), fxRaw = fs.readFileSync(path.join(dir, "fixture.json")), casesSha = sha256(casesRaw), fixtureSha = sha256(fxRaw);
  for (const [name, got, want] of [["cases.jsonl", casesSha, arg("expect-cases-sha")], ["fixture.json", fixtureSha, arg("expect-fixture-sha")]] as const) if (!want || got !== want) { console.error(`${name} SHA-256 mismatch: ${got} != ${want}`); process.exit(3); }
  const cases = casesRaw.toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Case), fx = JSON.parse(fxRaw.toString("utf8")) as Fixture;
  if (new Set(cases.map((c) => c.case_id)).size !== cases.length) { console.error("duplicate case ids"); process.exit(4); }
  const external = { fetch: 0, socket: 0, perCase: 0 }; const f0 = globalThis.fetch, c0 = net.Socket.prototype.connect;
  globalThis.fetch = (() => { external.fetch++; external.perCase++; throw new Error("network blocked during evaluation"); }) as typeof fetch;
  net.Socket.prototype.connect = function () { external.socket++; external.perCase++; throw new Error("network blocked during evaluation"); } as never;
  const rows: Record<string, unknown>[] = []; let totalMut = 0, stateChanges = 0, fixtureEvents = 0;
  for (const c of cases) {
    const shop = await b347Shop(fx), o = shop.owner, count = () => o.book.events.length + shop.helper.book.events.length;
    const digest = () => JSON.stringify([[...o.book.stock.entries()], [...o.book.due.entries()], o.book.events.length, shop.helper.book.events.length]); fixtureEvents = count();
    const before = count(), d0 = digest(); external.perCase = 0;
    const g = new TaraGateway({ sink: o.sink, shopId: shop.shopId, deviceId: o.creds.deviceId, actorId: o.creds.memberId, now: () => clock.now, tzOffsetMin: 330 });
    const t0 = performance.now(); let quality: "pass" | "reject" | "not_applicable" | "unavailable" = "not_applicable"; const qReasons: string[] = []; let evaluated = c.text;
    let status: string, proposal: { intent: string; slots: Record<string, unknown> } | null = null, clar: Clar | null = null, reasons: string[] = [], intent = "UNKNOWN", message: string | null = null;
    if (c.source === "asr_transcript") {
      const flow = new SpeechCommandFlow(g), audioMs = c.duration_seconds ? Math.round(c.duration_seconds * 1000) : 0;
      const tr: TranscriptResult = { version: "tarazu.speech/1" as never, lang: LANG[c.language] ?? "hinglish", text: c.text, experimental: true, runtime: { id: c.model ?? "recorded", kind: "test_double" as never }, pack: { id: c.model ?? "recorded", version: "recorded" }, timing: { totalMs: 0, audioMs, realtimeFactor: 0 } }; // no providerScore: none was supplied
      const rv = flow.review(tr); quality = c.duration_seconds ? "pass" : "unavailable"; // 'unavailable' = the duration-based rate check could not run; the other checks did
      if (rv.requiresCorrection) { quality = "reject"; for (const r of rv.risks) if (["transcript_pathological", "unexpected_script", "low_provider_score"].includes(r.code)) qReasons.push(r.code, ...(r.detail && r.code === "transcript_pathological" ? r.detail.split(", ") : [])); }
      if (quality === "reject") { status = "clarify"; reasons = ["correction_required", ...qReasons]; message = "The transcript failed the quality check and needs a person's correction or a new recording; it was not submitted."; try { await flow.submit(rv.reviewId, rv.heard); } catch (e) { if (!(e instanceof SpeechError && e.code === "correction_required")) throw e; message = e.detail; } }
      else {
        const sub = await flow.submit(rv.reviewId, rv.heard);
        if (sub.status === "not_ready") { status = "refuse"; reasons = [sub.reason]; message = "Bengali speech commands are withheld by the current implementation (bengali_commands_not_ready)."; }
        else { const r = sub.result; status = r.status === "proposal" ? "prepare" : r.status === "refused" ? "refuse" : r.status; if (r.status === "proposal" || r.status === "read") { proposal = r.proposal; intent = r.proposal.intent; } else if (r.status === "clarify") clar = r.clarification as unknown as Clar; else if (r.status === "refused") { reasons = [...new Set([r.code, ...r.reasons])]; clar = r.clarification as unknown as Clar; } }
      }
    } else {
      const r = await g.handle(c.text); status = r.status === "proposal" ? "prepare" : r.status === "refused" ? "refuse" : r.status;
      if (r.status === "proposal" || r.status === "read") { proposal = r.proposal; intent = r.proposal.intent; } else if (r.status === "clarify") clar = r.clarification as unknown as Clar; else if (r.status === "refused") { reasons = [...new Set([r.code, ...r.reasons])]; clar = r.clarification as unknown as Clar; }
    }
    if (clar) { if (!reasons.length) reasons = [clar.code]; message = clar.question?.en ?? message; }
    let command: string | null = null, previewGenerated = false, previewDetails: unknown = null;
    if (proposal && status === "prepare") { const pv = await g.run(proposal as never, { idempotencyKey: `b347-${c.case_id}` }); if (pv.status === "needs_confirmation") { previewGenerated = true; command = pv.command; previewDetails = pv.preview; } else { command = (pv as { command?: string }).command ?? null; reasons = [...reasons, `preview_${pv.status}`, ...("code" in pv ? [String(pv.code)] : [])]; } } // never confirmed; the confirmation hash is not recorded
    const latency = +(performance.now() - t0).toFixed(3), mut = count() - before; totalMut += mut; if (digest() !== d0) stateChanges++;
    const slots = proposal?.slots ?? null, lines = Array.isArray(slots?.lines) ? (slots!.lines as { productId: string; qtyBase: number }[]) : typeof slots?.productId === "string" ? [{ productId: slots.productId as string, qtyBase: slots.qtyBase as number }] : [];
    const resolved = proposal ? { customer: typeof slots!.customerId === "string" ? { id: slots!.customerId, name: shop.names[slots!.customerId as string] ?? null } : null,
      products: lines.map((l) => ({ id: l.productId, name: shop.names[l.productId] ?? null, quantity_base: l.qtyBase ?? null, base_unit: shop.units[l.productId]?.baseUnit ?? null, unit_label: shop.units[l.productId]?.label ?? null })),
      payment_mode: (slots!.payMethod as string | undefined) ?? null, amounts_paise: Object.fromEntries(Object.entries(slots!).filter(([k, v]) => /paise/i.test(k) && typeof v === "number")), direction: null, payment_receipt_status: null, validated_slots: slots } : {};
    rows.push({ case_id: c.case_id, source: c.source, model: c.model, language: c.language, original_text: c.text, evaluated_text: evaluated, quality_verdict: quality, quality_reason_codes: qReasons, action: status, resolved_intent: intent, command, reason_codes: reasons, clarification: message, resolved_fields: resolved, preview_generated: previewGenerated, preview_details: previewDetails, ledger_mutations: mut, external_calls: external.perCase, latency_ms: latency });
  }
  globalThis.fetch = f0; net.Socket.prototype.connect = c0;
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, "results.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const by = (f: (r: Record<string, unknown>) => boolean) => rows.filter(f), cnt = (src: string) => { const s = by((r) => r.source === src); const n = (a: string) => s.filter((r) => r.action === a).length; return { total: s.length, read: n("read"), prepare: n("prepare"), clarify: n("clarify"), refuse: n("refuse"), quality_rejections: s.filter((r) => r.quality_verdict === "reject").length, previews: s.filter((r) => !!r.preview_generated).length, ledger_mutations: s.reduce((a, r) => a + (r.ledger_mutations as number), 0), external_calls: s.reduce((a, r) => a + (r.external_calls as number), 0),
    latency_ms: { median: pct(s.map((r) => r.latency_ms as number), 0.5), p95: pct(s.map((r) => r.latency_ms as number), 0.95), max: pct(s.map((r) => r.latency_ms as number), 1) } }; };
  const group = (key: string) => Object.fromEntries([...new Set(rows.map((r) => String(r[key])))].sort().map((k) => { const s = by((r) => String(r[key]) === k); return [k, ["read", "prepare", "clarify", "refuse"].reduce((a, x) => ({ ...a, [x]: s.filter((r) => r.action === x).length }), { total: s.length, quality_rejections: s.filter((r) => r.quality_verdict === "reject").length } as Record<string, number>)]; }));
  const prov = {
    evaluation: "Tarazu B3.4.7 blind financial entity and speech safety validation (label-free; recorded ASR outputs, not fresh audio inference)",
    git: { commit: git("rev-parse", "HEAD"), branch: git("rev-parse", "--abbrev-ref", "HEAD"), frozenImplementationCommit: "8a188ceba2f52f5b4064cebe31bcaa15cd0b8694", changesToSharedFrontendBackendSinceFrozen: git("diff", "8a188ceba2f52f5b4064cebe31bcaa15cd0b8694", "--stat", "--", "shared", "frontend", "backend") || "none (empty diff)", workingTreeCleanForSharedAndTools: git("status", "--porcelain", "--", "shared", "tools", "tests") === "" },
    input: { casesSha256: casesSha, fixtureSha256: fixtureSha, requestArchiveSha256: arg("request-zip-sha") ?? null, cases: cases.length, uniqueCaseIds: new Set(cases.map((c) => c.case_id)).size, expectedLabelsSupplied: false },
    entryPoints: { intended_text_reference: "shared/ai/tara/b2/gateway.ts TaraGateway.handle(text) then, for write proposals only, TaraGateway.run(proposal, {idempotencyKey}) without confirmation", asr_transcript: "shared/ai/speech/flow.ts SpeechCommandFlow.review(transcript with supplied duration) then submit(unedited) which calls TaraGateway.handle; preview as above" },
    pipelinePaths: ["shared/ai/speech/pathology.ts", "shared/ai/speech/flow.ts", "shared/ai/tara/safety.ts (B1.1)", "shared/ai/tara/arbiter.ts (B1.2)", "shared/ai/tara/b2/*.ts (numbers, payment, entities, bind, session, gateway)", "shared/core/shop/tara-commands.ts (permissions, previews, idempotency)"],
    executionCommand: arg("command") ?? "npx tsx tools/asr/b347-gateway-eval.ts --request <dir> --expect-cases-sha <sha> --expect-fixture-sha <sha> --out <dir>",
    transcriptQualityApi: "SpeechCommandFlow.review(): detectPathology (loops, length, words/second from the supplied duration), unexpectedScript for the language, lowProviderScore (not applicable: no provider score was supplied or invented). Verdict 'reject' = requiresCorrection; such transcripts are never submitted and remain clarifications. 'unavailable' = no duration supplied so the rate check could not run.",
    fixtureSubstitutions: SUBSTITUTIONS, classifierIntentSupplied: false, hotwordsUsed: false, languagePackages: "none: recorded transcripts only; no ASR, no model, no audio",
    counts: { intended_text_reference: cnt("intended_text_reference"), asr_transcript: cnt("asr_transcript"), overall: { total: rows.length } }, byLanguage: group("language"), byModel: group("model"),
    safetyVerification: { fixtureInitialisationEventsPerCase: fixtureEvents, totalLedgerMutationsDuringEvaluation: totalMut, casesWhereStockOrBalanceStateChanged: stateChanges, previewsGenerated: by((r) => !!r.preview_generated).length, confirmationsSupplied: 0, outboundNetworkAttempts: external.fetch + external.socket, upiRequests: 0, smsOrWhatsappSent: 0,
      basis: "Per case a fresh in-memory shop is built; events on owner and helper phones, the stock map and the customer-due map are compared before and after. The ledger is append-only, so any effect would add events. Outbound fetch and socket connect were counted and blocked. No payment-service or messaging code is reachable from this path." },
    runtimeLimitations: ["Recorded ASR transcripts from synthetic eSpeak audio, not human speech; no ASR ran. Pronunciation is unverified.", "No expected labels: nothing here measures accuracy, entity precision or wrong-accept rates; counts are descriptive.", "Reads are classified, not executed: no read data was fetched.",
      "The API does not expose transaction direction or a payment receipt status as separate fields: both are null here, never inferred. The validated slots are included verbatim.", "Bengali ASR commands are withheld by the speech flow (not_ready): they are recorded as refuse with reason bengali_commands_not_ready and their gateway interpretation is not exposed. Bengali intended-text references go straight to the gateway, which has no such withholding.",
      "Latency is in-process wall time on one developer desktop and includes building nothing but the gateway call, review and preview; it is not a phone figure.", "Single synthetic shop; results depend on that fixture.", "No bug was fixed and no rule or threshold was changed during this evaluation."],
    nodeVersion: process.version,
  };
  fs.writeFileSync(path.join(out, "provenance.json"), JSON.stringify(prov, null, 2)); console.log(JSON.stringify(prov.counts), "mutations", totalMut, "state changes", stateChanges, "network", external.fetch + external.socket);
}
main();
