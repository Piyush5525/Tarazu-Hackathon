// Token helpers shared by the safety layer and the intent arbiter: Unicode-aware, digit-normalising, phrase matching on padded token strings.
import { asciiDigits } from "@/core/ledger/money";

export const tokenize = (s: string): string[] => asciiDigits(s).normalize("NFC").toLowerCase()
  .replace(/[’`]/g, "'").replace(/'s\b/g, "").replace(/₹\s*(\d[\d,.]*)/g, "$1 rs").replace(/\brs\.?\s*(\d[\d,.]*)/g, "$1 rs").replace(/(\d),(\d)/g, "$1$2")
  .replace(/(?<!\d)\.|\.(?!\d)/g, " ").split(/[^\p{L}\p{M}\p{N}.']+/u).map((t) => t.replace(/^'+|'+$/g, "")).filter(Boolean);
export const pad = (t: string[]) => " " + t.join(" ") + " ";
export const P = (s: string) => s.split("|").map((x) => pad(tokenize(x)));
export const any = (H: string, L: string[]) => L.some((p) => H.includes(p));
export const DEV = /[\u0900-\u097F]/;
