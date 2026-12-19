// Integer-only money and quantity helpers. No floating point ever touches a posted figure.
import type { BaseUnit } from "./types";

const DEVA = "०१२३४५६७८९", BENG = "০১২৩৪৫৬৭৮৯";
/** Hindi / Bengali digits and a decimal comma -> plain ASCII. */
export function asciiDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVA.indexOf(d))).replace(/[০-৯]/g, (d) => String(BENG.indexOf(d)));
}

/** round_half_up(a*b/c) for non-negative integers (BigInt inside, so no 2^53 surprises). */
export function mulDiv(a: number, b: number, c: number): number {
  if (![a, b, c].every(Number.isInteger) || a < 0 || b < 0 || c <= 0) throw new Error("mulDiv: non-negative integers, positive divisor");
  const A = BigInt(a), B = BigInt(b), C = BigInt(c);
  return Number((2n * A * B + C) / (2n * C));
}

export const lineTotal = (qtyBase: number, ratePaise: number, rateBase: number) => mulDiv(qtyBase, ratePaise, rateBase);

/** 110000 -> "₹1,100"; 125050 -> "₹1,250.50". */
export function inr(paise: number, signed = false): string {
  const neg = paise < 0, a = Math.abs(paise);
  const r = Math.trunc(a / 100), p = a % 100;
  const body = r.toLocaleString("en-IN") + (p ? "." + String(p).padStart(2, "0") : "");
  return (neg ? "-" : signed && paise > 0 ? "+" : "") + "₹" + body;
}

/** "250", "12.5", "₹1,200", "१२५" -> paise. Returns null when it is not a plain amount. */
export function parseRupees(input: string): number | null {
  const s = asciiDigits(input).replace(/[₹,\s]|rs\.?|rupees?|रुपये|रु/gi, "");
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, "0")) : 0);
}

/** Decimal string -> integer scaled by 10^scale, string arithmetic only. "0.5",1000 -> 500. */
export function parseScaled(input: string, perUnit: number): number | null {
  const s = asciiDigits(input).replace(/\s/g, "").replace(",", ".");
  const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(s);
  if (!m) return null;
  const digits = m[2] ?? "";
  const denom = 10 ** digits.length;
  const whole = Number(m[1]) * perUnit;
  const frac = digits ? mulDiv(Number(digits), perUnit, denom) : 0;
  return whole + frac;
}

export const UNIT_FACTORS: Record<BaseUnit, Record<string, number>> = {
  pc: { pc: 1, piece: 1, packet: 1, dozen: 12, box: 1, bottle: 1, pouch: 1 },
  g: { g: 1, kg: 1000 },
  ml: { ml: 1, l: 1000 },
};

/** "1.5 kg of a g-product" -> 1500. Count products accept whole units only. */
export function toBase(baseUnit: BaseUnit, amount: string, unit: string): number | null {
  const f = UNIT_FACTORS[baseUnit][unit];
  if (!f) return null;
  if (baseUnit === "pc") {
    const n = parseScaled(amount, f);
    return n !== null && Number.isInteger(n) && /^[\d.]+$/.test(asciiDigits(amount)) && !asciiDigits(amount).includes(".") ? n : null;
  }
  return parseScaled(amount, f);
}

/** Human quantity in base units: 1500 g -> "1.5 kg", 12 pc (packet) -> "12 packet". */
export function qty(baseUnit: BaseUnit, base: number, unitLabel = "pc"): string {
  const neg = base < 0 ? "-" : "", a = Math.abs(base);
  const big = baseUnit === "g" ? "kg" : baseUnit === "ml" ? "L" : "";
  if (!big) return `${neg}${a} ${unitLabel}`;
  if (a >= 1000) {
    const w = Math.trunc(a / 1000), f = a % 1000;
    return `${neg}${w}${f ? "." + String(f).padStart(3, "0").replace(/0+$/, "") : ""} ${big}`;
  }
  return `${neg}${a} ${baseUnit}`;
}

/** A stable short code from a string, for conflict ids (FNV-1a, 32-bit; ids only, not security). */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36).padStart(7, "0");
}
