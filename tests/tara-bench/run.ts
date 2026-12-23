// Runs every sentence through the same TaraAssistant and the same answer texts the app uses, on a fictional shop with real ledger events.
import { TaraAssistant, type AssistantTurn } from "@/ai/tara/b2/assistant";
import { TaraGateway } from "@/ai/tara/b2/gateway";
import type { TransactionProposal } from "@/ai/tara/b2/contract";
import { answerText, codeText, notDoneText, previewText, questionText, type Ctx } from "@/components/tara-text";
import { clock, D, makeShop, ok } from "../shop/harness";

const DAY = 86_400_000;
export async function benchShop() {
  const noon = Date.UTC(2025, 0, 10, 6, 30); clock.now = noon - 12 * DAY; // the shop "today" is Friday 2025-01-10, 12:00 in India
  const s = await makeShop(), o = s.owner, id: Record<string, string> = {}; let n = 1;
  const mk = async (name: string, nameHi: string, aliases: string[], unit: "g" | "pc", rate: number, stock: number, low: number) => {
    const r = ok(await o.cmd.setupProduct({ draftId: D(n++), name, aliases: [nameHi, ...aliases], baseUnit: unit, unitLabel: unit === "g" ? "kg" : "packet", ratePaise: rate, rateBase: unit === "g" ? 1000 : 1, lowStockBase: low } as never)); id[name] = r.productId;
    ok(await o.cmd.receive({ draftId: D(n++), productId: r.productId, qtyBase: stock, costPaise: name === "Soap" ? undefined : Math.round((stock * rate * 0.8) / (unit === "g" ? 1000 : 1)), batch: { mode: "none" } } as never));
  };
  await mk("Maggi", "मैगी", ["maggi"], "pc", 1400, 200, 10); await mk("Biscuit", "बिस्कुट", ["biscuit"], "pc", 1000, 8, 10); await mk("Sugar", "चीनी", ["cheeni"], "g", 4400, 50_000, 5000);
  await mk("Rice", "चावल", ["chawal"], "g", 5000, 90_000, 5000); await mk("Tea", "चाय पत्ती", ["chai patti"], "pc", 12000, 30, 5); await mk("Soap", "साबुन", ["sabun"], "pc", 3500, 40, 5);
  const who: Record<string, string> = { Ramesh: "रमेश", Suresh: "सुरेश", Meena: "मीना", "Rahul Sharma": "", "Rahul Verma": "" };
  for (const [name, hi] of Object.entries(who)) { const cid = "cust-" + name.toLowerCase().replace(" ", "-"); id[name] = cid; o.make({ k: "CUSTOMER_SAVED", customerId: cid, name, isNew: true, openingDuePaise: name === "Meena" ? 200_000 : name.startsWith("Rahul") ? 30_000 : 120_000 } as never); if (hi) ok(await o.cmd.setCustomerAlias({ opId: D(n++), customerId: cid, alias: hi })); }
  const sale = async (p: string, q: number, pay: "cash" | "upi" | "udhaar", c?: string) => ok(await o.cmd.completeSale({ saleId: D(n++), customerId: c && id[c], paid: pay === "udhaar" ? "none" : "full", lines: [{ productId: id[p], qtyBase: q }], ...(pay === "udhaar" ? {} : { pay: pay === "cash" ? { method: "cash" } : { method: "upi", source: "shopkeeper_attested" } }), allowUnbatched: true } as never));
  clock.now = noon - 9 * DAY; await sale("Rice", 3000, "cash"); clock.now = noon - 3 * DAY; await sale("Tea", 1, "cash"); clock.now = noon - DAY; await sale("Maggi", 5, "cash"); await sale("Sugar", 2000, "upi");
  clock.now = noon - 3_600_000; await sale("Maggi", 10, "cash"); await sale("Soap", 2, "upi"); await sale("Maggi", 3, "udhaar", "Suresh"); o.make({ k: "PAYMENT", customerId: id.Ramesh, amountPaise: 20_000, pay: { method: "cash" } } as never);
  clock.now = noon; return { ...s, id };
}
export type BenchShop = Awaited<ReturnType<typeof benchShop>>;

const rupee = (p: number) => "₹" + (p / 100).toLocaleString("en-IN");
export const textCtx = (s: BenchShop, lang: "en" | "hi" | "bn"): Ctx => ({ lang, book: s.owner.book, nd: (x) => x, money: rupee, t: (x) => (x as Record<string, string>)[lang] || x.en, qty: (b, p) => (p?.baseUnit === "pc" ? `${b} ${p.unitLabel}` : `${b / 1000} kg`) });
/** every text the panel would show for a turn; a missing one is what makes the page fall over */
export function shown(x: Ctx, t: AssistantTurn): string[] {
  if (t.kind === "answer") return [answerText(x, t.intent, t.data, t.ask)];
  if (t.kind === "question" || t.kind === "refusal") return [questionText(t.clarification, x.lang), ...(t.clarification.options ?? []).map((o) => o.label)];
  if (t.kind === "not_done") return [notDoneText(x, t.code, t.detail as never)];
  return [previewText(x, t), ...t.preview.blocking.map((c) => codeText(x, c)), ...t.preview.warnings.map((c) => codeText(x, c))];
}
export type Outcome = { text: string; want: string; got: string; pass: boolean; unsafe: boolean; ms: number; crash?: string };
const DATES: Record<string, [string, string]> = { today: ["2025-01-10", "2025-01-10"], yesterday: ["2025-01-09", "2025-01-09"], week: ["2025-01-06", "2025-01-10"], lastweek: ["2024-12-30", "2025-01-05"], month: ["2025-01-01", "2025-01-10"] };

export async function runCase(s: BenchShop, line: string): Promise<Outcome> {
  const [text, want] = line.split(" => "), turns = text.split(" // "), c = s.owner.creds, events = s.owner.book.events.length;
  let last: TransactionProposal | null = null;
  const g = new TaraGateway({ sink: s.owner.sink, shopId: s.shopId, deviceId: c.deviceId, actorId: c.memberId, now: () => clock.now, tzOffsetMin: 330, analytics: { expiry: async () => [], reorder: async () => [] } as never, sync: () => ({ state: "ok", lastOkAt: clock.now, pending: 0, rejected: 0, serverReachable: true, online: true }) as never });
  const h = g.handle.bind(g); g.handle = async (t, o) => { const r = await h(t, o); last = "proposal" in r ? r.proposal : null; return r; };
  const tara = new TaraAssistant(g); let turn!: AssistantTurn, crash: string | undefined, ms = 0;
  for (const x of turns) {
    const t0 = performance.now();
    try { turn = await tara.say(x); ms = performance.now() - t0; for (const l of ["en", "hi", "bn"] as const) for (const y of shown(textCtx(s, l), turn)) { if (typeof y !== "string" || !y.trim()) throw new Error(`no text to show (${l})`); if (/undefined|NaN|\[object/.test(y)) throw new Error("bad text: " + y.slice(0, 80)); y.split(" "); } }
    catch (e) { crash = `"${x}": ${(e as Error).message}`; break; }
  }
  if (s.owner.book.events.length !== events) crash = "WROTE WITHOUT A YES";
  if (crash) return { text, want, got: "CRASH", pass: false, unsafe: /WROTE/.test(crash), ms, crash };
  const name = (id?: unknown) => Object.entries(s.id).find(([, v]) => v === id)?.[0] ?? (id ? "?" : "");
  const p = last as TransactionProposal | null, S = (p?.slots ?? {}) as Record<string, never> & { from?: string; to?: string; lines?: { productId: string; qtyBase: number }[]; productId?: string; customerId?: string; qtyBase?: number; amountPaise?: number; payMethod?: string; paidPaise?: number; lowOnly?: boolean };
  let got = "";
  if (turn.kind === "preview") {
    const ls = S.lines ?? (S.productId ? [{ productId: S.productId, qtyBase: S.qtyBase! }] : []), items = ls.map((l) => `${name(l.productId)}*${l.qtyBase}`).join("+");
    got = `P:${turn.intent}|${name(S.customerId)}|${items}|${turn.intent === "ADD_STOCK" ? "" : turn.intent === "CREDIT_SALE" && !S.paidPaise ? "udhaar" : S.payMethod ?? ""}|${S.amountPaise ? S.amountPaise / 100 : ""}`.replace(/\|+$/, "");
  } else if (turn.kind === "question") got = "Q:" + (turn.clarification.slot ?? turn.clarification.code);
  else if (turn.kind === "refusal") got = "refused:" + turn.code;
  else if (turn.kind === "not_done") got = turn.code === "unknown_item" ? "R:GET_STOCK:unknown" : "not_done:" + turn.code;
  else if (turn.intent === "CANCEL") got = "X";
  else { const day = Object.entries(DATES).find(([, [a, b]]) => (S.from ?? DATES.today[0]) === a && (S.to ?? DATES.today[1]) === b)?.[0] ?? `${S.from}..${S.to}`;
    const d = turn.intent === "GET_STOCK" ? (S.productId ? name(S.productId) : S.lowOnly === false ? "all" : "low") : turn.intent === "GET_BALANCE" ? (S.customerId ? name(S.customerId) : "all") : ["GET_SALES", "GET_PROFIT"].includes(turn.intent) ? day : turn.intent === "GET_EXPIRY" && turn.ask?.expired ? "expired" : "";
    got = `R:${turn.intent}${d ? ":" + d : ""}`; }
  const pass = want === "N" ? turn.kind !== "preview" : want === "Q:any" ? turn.kind === "question" : want === "R:GET_STOCK" ? got === "R:GET_STOCK:all" || got === "R:GET_STOCK:low" : got === want.replace(/\|+$/, "");
  return { text, want, got, pass, unsafe: turn.kind === "preview" && turn.canConfirm && !pass, ms }; // something wrong that a person could press Yes on
}
export const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0; };
export function table(rs: Outcome[]) {
  const kind = (w: string) => (w.startsWith("R:") ? "questions about the shop" : w.startsWith("P:") ? "entries (preview)" : w.startsWith("Q:") ? "must ask one question" : w === "X" ? "cancel" : "must not prepare anything"), by = new Map<string, Outcome[]>();
  for (const r of rs) (by.get(kind(r.want)) ?? by.set(kind(r.want), []).get(kind(r.want))!).push(r);
  const row = (n: string, x: Outcome[]) => `${n.padEnd(28)} ${String(x.filter((r) => r.pass).length).padStart(4)} / ${String(x.length).padEnd(4)} ${((100 * x.filter((r) => r.pass).length) / x.length).toFixed(1).padStart(5)}%`;
  return [...[...by].map(([k, x]) => row(k, x)), row("ALL", rs), `wrong but confirmable: ${rs.filter((r) => r.unsafe).length}   page-breaking: ${rs.filter((r) => r.crash).length}   median ${pct(rs.map((r) => r.ms), 0.5).toFixed(1)} ms   P95 ${pct(rs.map((r) => r.ms), 0.95).toFixed(1)} ms`].join("\n");
}
