import { createHash } from "node:crypto"; import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { DEV, VALIDATION } from "./cases";
import { benchShop, runCase, table, type Outcome } from "./run";
const run = async (xs: string[]) => { const s = await benchShop(), out: Outcome[] = []; for (const x of xs) out.push(await runCase(s, x)); return out; };
const save = (n: string, x: string) => { if (process.env.TARA_BENCH_OUT) fs.writeFileSync(`${process.env.TARA_BENCH_OUT}/${n}.txt`, x); };

describe("Tara on developer-authored sentences", () => {
  it("development set", async () => {
    const rs = await run(DEV); save("dev-total", `development (${rs.length})\n` + table(rs));
    save("dev", rs.filter((r) => !r.pass).map((r) => `${r.text}\n    want ${r.want}\n    got  ${r.got}${r.crash ? "  " + r.crash : ""}`).join("\n"));
    expect(DEV.length).toBeGreaterThanOrEqual(300); expect(rs.filter((r) => r.crash)).toEqual([]); expect(rs.filter((r) => r.unsafe)).toEqual([]); expect(rs.filter((r) => r.pass).length).toBeGreaterThanOrEqual(299);
  }, 60_000);
  it("validation set: totals only, so its sentences are not used for tuning", async () => {
    const rs = await run(VALIDATION); save("validation-total", `validation (${rs.length}) sha256 ${createHash("sha256").update(VALIDATION.join("\n")).digest("hex").slice(0, 16)}\n` + table(rs));
    expect(rs.filter((r) => r.crash).length).toBe(0); expect(rs.filter((r) => r.unsafe).length).toBe(0); expect(rs.filter((r) => r.pass).length).toBeGreaterThanOrEqual(97);
  }, 60_000);
});
