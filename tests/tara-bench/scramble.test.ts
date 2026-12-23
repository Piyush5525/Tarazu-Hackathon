// Scrambled conversations: words of the benchmark sentences cut, joined and shuffled (fixed seed, the same every run). Nobody knows the right answer
// to these, so only what must ALWAYS hold is checked: no crash, no empty or broken text in any language, and nothing is written without a Yes.
import { describe, expect, it } from "vitest";
import { DEV } from "./cases";
import { benchShop, runCase } from "./run";
let x = 20261224; const rnd = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return (x >>> 9) % n; };
describe("Tara on scrambled conversations", () => {
  it("never breaks and never writes by itself", async () => {
    const s = await benchShop(), said = DEV.flatMap((l) => l.split(" => ")[0].split(" // ")), odd = ["", "₹", "0", "-5", "99999999999", "1/0", "??", "🙂", "\u200d", "nahi", "aur", "aur kal", "cancel", "haan", "৩", "१५", "1,500", ".5"], bad: string[] = [];
    for (let i = 0; i < 2500; i++) {
      const turn = () => { const a = said[rnd(said.length)].split(" "), b = said[rnd(said.length)].split(" "), k = rnd(6); const w = k === 0 ? a : k === 1 ? [...a.slice(0, 1 + rnd(a.length)), ...b.slice(rnd(b.length))] : k === 2 ? [...a, odd[rnd(odd.length)]] : k === 3 ? [odd[rnd(odd.length)]] : k === 4 ? a.filter(() => rnd(4) > 0) : [...a].sort(() => rnd(3) - 1); return w.join(" ") || "x"; };
      const text = Array.from({ length: 1 + rnd(3) }, turn).join(" // "), r = await runCase(s, text + " => N"); if (r.crash) bad.push(r.crash + "   IN   " + text);
    }
    expect(bad.slice(0, 12)).toEqual([]);
  }, 60_000);
});
