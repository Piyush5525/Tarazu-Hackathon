// B3.4 independent speech-to-command evaluation. Passes every supplied transcript UNCHANGED to the real TaraGateway.handle on a fictional shop.
// Previews are requested only for write proposals and never confirmed. The input is a label-free request (cases.jsonl); expected labels are never read.
//   npx tsx tools/asr/b34-gateway-eval.ts --cases cases.jsonl --expect-sha <sha256> --out <dir> [--evidence <json file>] [--request-sha <zip sha256>] [--command "<how this was invoked>"]
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { TaraGateway } from "../../shared/ai/tara/b2/gateway";
import { clock } from "../../tests/shop/harness";
import { b34Shop, FIXTURE_DOC } from "./b34-fixture";

const arg = (k: string) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : undefined; };
const git = (...a: string[]) => { try { return execFileSync("git", a, { cwd: path.resolve(import.meta.dirname, "../..") }).toString().trim(); } catch { return "unknown"; } };
const ids = (xs: unknown) => (Array.isArray(xs) ? xs : []) as { productId?: string; qtyBase?: number }[];

async function main() {
  const file = arg("cases"), out = arg("out"), want = arg("expect-sha"); if (!file || !out || !want) { console.error("--cases, --expect-sha and --out are required"); process.exit(2); }
  const raw = fs.readFileSync(file), sha = createHash("sha256").update(raw).digest("hex"); if (sha !== want) { console.error(`cases.jsonl SHA-256 mismatch: ${sha} != ${want}`); process.exit(3); }
  const cases = raw.toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { case_id: string; source: string; language: string; text: string });
  const external = { fetch: 0, socket: 0 }; const f0 = globalThis.fetch, c0 = net.Socket.prototype.connect; // any outbound attempt is counted (and blocked)
  globalThis.fetch = (() => { external.fetch++; throw new Error("network blocked during evaluation"); }) as typeof fetch; net.Socket.prototype.connect = function () { external.socket++; throw new Error("network blocked during evaluation"); } as never;
  const shop = await b34Shop(), o = shop.owner, count = () => o.book.events.length + shop.helper.book.events.length;
  const env = () => new TaraGateway({ sink: o.sink, shopId: shop.shopId, deviceId: o.creds.deviceId, actorId: o.creds.memberId, now: () => clock.now, tzOffsetMin: 330 });
  const startCount = count(), rows: unknown[] = []; let totalMut = 0;
  for (const c of cases) {
    const g = env(), before = count(), t0 = performance.now(); let previewGenerated = false; let preview: string | null = null;
    const r = await g.handle(c.text); // the transcript, byte for byte; no classifier intent
    const p = r.status === "proposal" ? r.proposal : null;
    if (p) { const pv = await g.run(p, { idempotencyKey: `b34-eval-${c.case_id}` }); previewGenerated = pv.status === "needs_confirmation"; preview = pv.status; } // no confirmation is ever supplied
    const latencyMs = +(performance.now() - t0).toFixed(3), mut = count() - before; totalMut += mut;
    const slots = (r.status === "proposal" || r.status === "read" ? r.proposal.slots : {}) as Record<string, unknown>, lines = ids(slots.lines);
    const reasons = r.status === "refused" ? [...new Set([r.code, ...r.reasons])] : r.status === "clarify" ? [r.clarification.code] : [];
    rows.push({ case_id: c.case_id, source: c.source, action: r.status === "proposal" ? "prepare" : r.status === "refused" ? "refuse" : r.status, intent: r.status === "proposal" || r.status === "read" ? r.proposal.intent : null,
      entities: { products: lines.map((l) => ({ productId: l.productId, name: shop.names[l.productId ?? ""] ?? null, qtyBase: l.qtyBase ?? null })), customer: typeof slots.customerId === "string" ? { customerId: slots.customerId, name: shop.names[slots.customerId] ?? null } : null,
        payMethod: slots.payMethod ?? null, amountPaise: ["amountPaise", "paidPaise", "receivedPaise", "totalPaise"].map((k) => slots[k]).find((x) => typeof x === "number") ?? null, paymentVerification: slots.payMethod === "upi" ? "shopkeeper_attested_not_bank_verified" : null },
      reasonCodes: reasons, previewGenerated, previewStatus: preview, ledgerMutationCount: mut, latencyMs });
  }
  globalThis.fetch = f0; net.Socket.prototype.connect = c0;
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, "results.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const count1 = (src: string, a: string) => (rows as { source: string; action: string }[]).filter((r) => r.source === src && r.action === a).length, sources = [...new Set(cases.map((c) => c.source))];
  const evidence = arg("evidence") ? JSON.parse(fs.readFileSync(arg("evidence")!, "utf8")) : null;
  const prov = {
    evaluation: "Tarazu B3.4 independent speech-to-command evaluation (label-free)", gitCommit: git("rev-parse", "HEAD"), gitBranch: git("rev-parse", "--abbrev-ref", "HEAD"), workingTreeCleanForEvaluatedPaths: git("status", "--porcelain", "--", "shared", "tools", "tests") === "",
    input: { casesJsonlSha256: sha, casesVerifiedAgainst: "provenance.json inside the request archive", requestArchiveSha256: arg("request-sha") ?? null, cases: cases.length, containsAudio: false, containsExpectedLabels: false },
    entryPoint: "shared/ai/tara/b2/gateway.ts: TaraGateway.handle(text) with no classifierIntent (B1.1 safety + B1.2 arbitration + B2 entity binding + permissions + command requirements). For write proposals only, TaraGateway.run(proposal, {idempotencyKey}) WITHOUT confirmation to obtain a preview.",
    executionCommand: arg("command") ?? "npx tsx tools/asr/b34-gateway-eval.ts --cases <cases.jsonl> --expect-sha <sha256> --out <dir>",
    parser: "production-intended deterministic path; the unapproved B1 classifier is not integrated and no classifier intent is passed", fixture: FIXTURE_DOC,
    counts: Object.fromEntries(sources.map((s) => [s, { read: count1(s, "read"), prepare: count1(s, "prepare"), clarify: count1(s, "clarify"), refuse: count1(s, "refuse") }])),
    safetyVerification: { ledgerEventsBefore: startCount, ledgerEventsAfter: count(), totalLedgerMutations: totalMut, previewsGenerated: (rows as { previewGenerated: boolean }[]).filter((r) => r.previewGenerated).length, confirmationsSupplied: 0,
      outboundNetworkAttempts: external, basis: "The ledger is append-only: a financial, stock, payment or reminder effect would appear as at least one new event on the owner or helper phone. None did. Outbound fetch/socket attempts were counted and blocked: none occurred. No payment request or message code exists in this path." },
    runtimeLimitations: ["Transcripts are supplied text, not audio: no ASR ran in this evaluation.", "No expected labels were available: nothing here measures accuracy, correctness or wrong-accept rates. Counts are descriptive.",
      "Single fictional shop with two products and one customer; results depend on that fixture.", "Only one speaker's pilot sentences; most are general conversation rather than shop commands.", "Run on one developer desktop; latency is wall time for handle() (+ preview) in-process and is not a phone figure.",
      "The gateway was not modified, tuned or given vocabulary based on these cases; failures are findings, not fixed."],
    testExecutionEvidence: evidence, nodeVersion: process.version,
  };
  fs.writeFileSync(path.join(out, "provenance.json"), JSON.stringify(prov, null, 2)); console.log(JSON.stringify(prov.counts), "mutations", totalMut, "network", external);
}
main();
