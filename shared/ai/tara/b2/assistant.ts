// FINAL HANDOVER: the one object a Tara screen needs. It wraps TaraGateway and owns the read / question / preview / confirm cycle so the UI
// cannot get it wrong:
//   - every write is previewed by the ledger first (needs_confirmation + previewHash) and only `confirm()` with that exact preview writes;
//   - one idempotency key per proposal, reused for its preview and its confirmation (a retry is `already_done`, never a second write);
//   - ANY new turn (say, pick, cancel) voids the pending preview, so a correction can never confirm a stale preview;
//   - reads are executed and returned as data; nothing here formats numbers or does arithmetic.
// Typed text and reviewed speech text (SpeechCommandFlow) both enter through `say()`.
import type { Reply } from "@/core/shop/tara-commands";
import type { B2Result, Clarification, TransactionProposal } from "./contract";
import { TaraGateway, type GatewayEnv } from "./gateway";
import type { ValidatedTransaction } from "./transaction";
import type { SpeechFlowResult } from "@/ai/speech/flow";
import type { ReadAsk } from "./ask";

/** a report that never comes back (a stuck background worker) must not leave the person waiting */
const READ_MS = 8000;
const inTime = <T>(p: Promise<T>): Promise<T | null> => { let t: ReturnType<typeof setTimeout>; return Promise.race([p, new Promise<null>((ok) => { t = setTimeout(() => ok(null), READ_MS); })]).finally(() => clearTimeout(t)); };

export type AssistantTurn =
  | { kind: "answer"; intent: string; data: unknown; cancelledDraft?: boolean; ask?: ReadAsk; slots?: Record<string, unknown> }
  | { kind: "question"; clarification: Clarification }
  | { kind: "refusal"; code: string; clarification: Clarification }
  | { kind: "preview"; intent: string; preview: Extract<Reply, { status: "needs_confirmation" }>["preview"]; transaction: ValidatedTransaction | null; canConfirm: boolean }
  | { kind: "not_done"; code: string; detail?: string };

export type ConfirmResult =
  | { kind: "saved"; eventIds: string[]; repeated: boolean }
  | { kind: "not_saved"; code: string; detail?: string };

const newKey = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return "tara-" + c.randomUUID().replace(/[^A-Za-z0-9]/g, "").slice(0, 32);
  return "tara-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
};

export class TaraAssistant {
  readonly gateway: TaraGateway;
  private pending: { proposal: TransactionProposal; key: string; previewHash: string } | null = null;
  constructor(envOrGateway: GatewayEnv | TaraGateway, private o: { key?: () => string } = {}) {
    this.gateway = envOrGateway instanceof TaraGateway ? envOrGateway : new TaraGateway(envOrGateway);
  }

  /** is a preview waiting for Yes? */
  get awaitingConfirmation(): boolean { return this.pending !== null; }

  /** one utterance (typed, an option label, or reviewed speech text). Never writes. */
  async say(text: string): Promise<AssistantTurn> {
    this.pending = null; // whatever was previewed before is void: the person said something new
    return this.turn(await this.gateway.handle(text));
  }

  /** Reviewed speech: `submit` is SpeechCommandFlow.submit bound to a review the person confirmed; that flow judges the text through THIS
   *  assistant's gateway (`this.gateway.handle`), exactly like typed text. Any earlier preview is void first, and nothing is written here:
   *  a proposal becomes a preview that still needs the person's Yes. */
  async heard(submit: (gateway: { handle: TaraGateway["handle"] }) => Promise<SpeechFlowResult>): Promise<AssistantTurn> {
    this.pending = null;
    const r = await submit({ handle: (t, o) => this.gateway.handle(t, o) });
    if (r.status === "not_ready") return { kind: "not_done", code: r.reason };
    return this.turn(r.result);
  }

  /** the person said No: nothing is written and the preview is void */
  reject(): void { this.pending = null; }

  /** the person said Yes to the CURRENT preview */
  async confirm(): Promise<ConfirmResult> {
    const p = this.pending;
    if (!p) return { kind: "not_saved", code: "nothing_to_confirm" };
    this.pending = null; // one Yes per preview
    const r = await this.gateway.run(p.proposal, { idempotencyKey: p.key, confirmation: { previewHash: p.previewHash } });
    if (r.status === "done") return { kind: "saved", eventIds: r.eventIds, repeated: false };
    if (r.status === "already_done") return { kind: "saved", eventIds: r.eventIds, repeated: true };
    if (r.status === "refused") return { kind: "not_saved", code: String(r.code), detail: r.detail };
    return { kind: "not_saved", code: r.status === "needs_confirmation" ? "stale_preview" : "unexpected_reply" };
  }

  /** "how is my shop doing": several ledger reports side by side. One this person may not see (profit for a helper) is left out, never estimated. */
  private async summary(p: TransactionProposal, ask: ReadAsk): Promise<AssistantTurn> {
    const get = async (intent: string, slots: Record<string, unknown>) => { const x = await inTime(this.gateway.run({ ...p, intent, slots })); return x?.status === "ok" ? x.data : null; };
    const range = p.slots, [sales, profit, low, dues, expiry] = await Promise.all([get("GET_SALES", range), get("GET_PROFIT", range), get("GET_STOCK", { lowOnly: true }), get("GET_BALANCE", {}), get("GET_EXPIRY", {})]);
    return sales ? { kind: "answer", intent: "SUMMARY", data: { sales, profit, low, dues, expiry }, ask, slots: range } : { kind: "not_done", code: "too_slow" };
  }

  private async turn(r: B2Result): Promise<AssistantTurn> {
    if (r.status === "clarify") return { kind: "question", clarification: r.clarification };
    if (r.status === "refused") return { kind: "refusal", code: String(r.code), clarification: r.clarification };
    if (r.status === "read") {
      if (r.proposal.intent === "CANCEL") return { kind: "answer", intent: "CANCEL", data: null, cancelledDraft: !!r.cancelledDraft };
      if (r.ask?.unknown) return { kind: "not_done", code: r.ask.unknown.what === "item" ? "unknown_item" : "unknown_customer", detail: r.ask.unknown.name };
      if (r.ask?.summary) return this.summary(r.proposal, r.ask);
      const x = await inTime(this.gateway.run(r.proposal)); if (!x) return { kind: "not_done", code: "too_slow" };
      return x.status === "ok" ? { kind: "answer", intent: r.proposal.intent, data: x.data, ask: r.ask, slots: r.proposal.slots } : { kind: "not_done", code: x.status === "refused" ? String(x.code) : x.status };
    }
    const key = (this.o.key ?? newKey)();
    const pv = await this.gateway.run(r.proposal, { idempotencyKey: key });
    if (pv.status !== "needs_confirmation") return { kind: "not_done", code: pv.status === "refused" ? String(pv.code) : pv.status, ...(pv.status === "refused" && pv.detail ? { detail: pv.detail } : {}) };
    const canConfirm = pv.preview.blocking.length === 0 && (r.proposal.transaction?.blocking.length ?? 0) === 0;
    if (canConfirm) this.pending = { proposal: r.proposal, key, previewHash: pv.previewHash };
    return { kind: "preview", intent: r.proposal.intent, preview: pv.preview, transaction: r.proposal.transaction ?? null, canConfirm };
  }
}
