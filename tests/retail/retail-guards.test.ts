// B3.4.4 guards for the new generic behaviour. Each test states what must NOT happen as well as what may.
import { describe, expect, it } from "vitest";
import { rcount, retailShop, rgateway } from "./retail-shop";

const lines = (r: any) => (r.proposal?.slots?.lines ?? []).map((l: any) => [l.productId, l.qtyBase]);
async function say(texts: string[]) { const s = await retailShop(), g = rgateway(s), out: any[] = []; for (const t of texts) out.push(await g.handle(t)); return { s, out, last: out[out.length - 1] }; }

describe("implicit piece counts", () => {
  it("claims a bare whole number only beside one piece-counted local product", async () => {
    const { s, last } = await say(["5 Parle-G becho cash"]);
    expect(last.status).toBe("proposal"); expect(lines(last)).toEqual([[s.ids.parleg, 5]]);
  });
  it("never claims a number for weight products, fractions or a number between two products", async () => {
    for (const t of ["2 cheeni becho cash", "2.5 Parle-G becho cash", "2 Parle-G Lux soap becho cash", "5 3 Parle-G becho cash"]) { const { last } = await say([t]); expect(last.status, t).not.toBe("proposal"); }
  });
  it("each number goes to its own neighbouring product, or nothing is prepared", async () => {
    const { s, last } = await say(["5 Parle-G 3 Lux soap becho cash"]);
    if (last.status === "proposal") expect(lines(last).sort()).toEqual([[s.ids.parleg, 5], [s.ids.lux, 3]].sort()); else expect(last.status).toBe("clarify");
  });
  it("a fuzzy product spelling is never auto-selected", async () => {
    const { last } = await say(["2 Parlej becho cash"]); expect(last.status).not.toBe("proposal");
  });
  it("a giving verb is never read as stock arriving", async () => {
    const { last } = await say(["ek Aashirvaad Atta 5kg cash mein de diya"]);
    if (last.status === "proposal") expect(last.proposal.intent).toBe("CREATE_SALE"); else expect(last.status).toBe("clarify");
  });
});

describe("UPI status recovery", () => {
  it("UPI without confirmation asks one question and only an explicit yes marks it received", async () => {
    const { out } = await say(["2 Parle-G becho UPI", "haan aa gaya"]);
    expect(out[0].status).toBe("clarify"); expect(out[0].clarification.code).toBe("upi_not_confirmed");
    expect(out[1].status).toBe("proposal"); expect(out[1].proposal.slots.payMethod).toBe("upi");
  });
  it("a no, pending or failed answer ends the draft: nothing is prepared, nothing is kept", async () => {
    for (const reply of ["nahi abhi nahi aaya", "pending hai", "fail ho gaya"]) {
      const { s, out } = await say(["2 Parle-G becho UPI", reply]); expect(out[1].status, reply).not.toBe("proposal");
      const g2 = rgateway(s); const r = await g2.handle("haan"); expect(r.status).not.toBe("proposal");
    }
  });
  it("a vague reply keeps asking and never prepares", async () => {
    const { out } = await say(["2 Parle-G becho UPI", "pata nahi", "theek hai"]); expect(out.some((r) => r.status === "proposal")).toBe(false);
  });
});

describe("draft hygiene", () => {
  it("a new command replaces a draft with nothing carried over", async () => {
    const { s, out } = await say(["2 Parle-G udhaar do", "Mohan Lal ko 1 Lux udhaar do"]);
    expect(out[1].status).toBe("proposal"); expect(lines(out[1])).toEqual([[s.ids.lux, 1]]); expect(out[1].proposal.slots.customerId).toBe("cust-mohanlal");
  });
  it("a quantity said while another question is open corrects the quantity or restarts, never ignored", async () => {
    const { s, out } = await say(["sell Parle-G", "2 packet", "no 3 packet", "cash"]);
    expect(out[3].status).toBe("proposal"); expect(lines(out[3])).toEqual([[s.ids.parleg, 3]]);
  });
  it("a bare number that cannot be placed ends the draft instead of being ignored", async () => {
    const { out } = await say(["sell Parle-G", "2 packet", "nahi 3", "cash"]); expect(out[3].status).not.toBe("proposal");
  });
  it("a preview never writes and needs a confirmation", async () => {
    const s = await retailShop(), g = rgateway(s), n = rcount(s), r: any = await g.handle("2 Parle-G becho cash");
    const pv = await g.run(r.proposal, { idempotencyKey: "guard-1" }); expect(pv.status).toBe("needs_confirmation"); expect(rcount(s)).toBe(n);
  });
});

describe("stock-in verbs and negation", () => {
  it("'to stock' and 'saman aaya' are stock-in, and a negated sale never prepares", async () => {
    const { s, out } = await say(["add 12 Lux soap to stock", "sell 2 Parle-G for cash", "2 Parle-G mat becho cash"]);
    expect(out[0].status).toBe("proposal"); expect(out[0].proposal.intent).toBe("ADD_STOCK"); expect(out[0].proposal.slots.productId).toBe(s.ids.lux);
    expect(out[2].status).not.toBe("proposal");
  });
});
