// Structural validation of the exported A1 model bundles before they are trusted. A corrupt, truncated or
// tampered bundle must make the engine fall back to statistics, never crash or loop forever.
import { shortHash } from "../../../../shared/core/ledger/money";
import { isDateKey } from "./calendar";

export type PredictFn = (bundle: any, key: string, u: number[], p: number[], category: number, day: string) => number | null;
export type V1ForecastFn = (days: { units: number; fullStock: boolean }[], h: number, bundle: any) => { units: number | null; method: string; review?: boolean };

const KEYS = ["short_7", "short_15", "short_30", "annual_7", "annual_15", "annual_30"] as const;
const NAMES = new Set(["rf", "extra", "annual", "avg7", "avg28", "avg90", "blend"]);
export const N_FEATURES = { short: 14, annual: 15 } as const;

export function validateV2Bundle(b: any): { ok: true; version: string; categories: string[] } | { ok: false; reason: string } {
  try {
    if (!b || typeof b !== "object" || !b.models || typeof b.models !== "object") return { ok: false, reason: "bundle has no models" };
    if (!Array.isArray(b.categories) || !b.categories.length || !b.categories.every((c: unknown) => typeof c === "string")) return { ok: false, reason: "bundle categories invalid" };
    if (!Array.isArray(b.holidays) || !b.holidays.every(isDateKey)) return { ok: false, reason: "bundle holidays invalid" };
    for (const key of KEYS) {
      const m = b.models[key];
      if (!m || typeof m !== "object") return { ok: false, reason: `model ${key} missing` };
      const h = Number(key.split("_")[1]);
      if (m.h !== h) return { ok: false, reason: `model ${key} has horizon ${m.h}` };
      if (!NAMES.has(m.name)) return { ok: false, reason: `model ${key} has unknown kind ${m.name}` };
      if (m.trees === undefined) { if (m.name === "rf" || m.name === "extra") return { ok: false, reason: `model ${key} has no trees` }; continue; }
      if (!Array.isArray(m.trees) || !m.trees.length) return { ok: false, reason: `model ${key} trees invalid` };
      const nf = key.startsWith("annual") ? N_FEATURES.annual : N_FEATURES.short;
      for (const t of m.trees) {
        if (!Array.isArray(t) || !t.length) return { ok: false, reason: `model ${key} has an empty tree` };
        for (let i = 0; i < t.length; i++) {
          const n = t[i];
          if (!Array.isArray(n)) return { ok: false, reason: `model ${key} node ${i} invalid` };
          if (n.length === 1) { if (!Number.isFinite(n[0]) || n[0] < 0) return { ok: false, reason: `model ${key} leaf ${i} invalid` }; continue; }
          const [f, cut, l, r] = n;
          // children must come after their parent, so every walk ends
          if (n.length !== 4 || !Number.isInteger(f) || f < 0 || f >= nf || !Number.isFinite(cut) || !Number.isInteger(l) || !Number.isInteger(r) || l <= i || r <= i || l >= t.length || r >= t.length)
            return { ok: false, reason: `model ${key} node ${i} invalid` };
        }
      }
    }
    return { ok: true, version: "a1-v2#" + shortHash(JSON.stringify(b)), categories: b.categories as string[] };
  } catch (e) { return { ok: false, reason: "bundle unreadable: " + (e as Error).message }; }
}

export function validateV1Bundle(b: any): boolean {
  try {
    if (!b || typeof b !== "object") return false;
    const f = b["30"];
    if (!f || f.method !== "forest" || !Array.isArray(f.trees) || !f.trees.length) return false;
    for (const t of f.trees) {
      if (!Array.isArray(t) || !t.length) return false;
      for (let i = 0; i < t.length; i++) {
        const n = t[i];
        if (!Array.isArray(n)) return false;
        if (n.length === 1) { if (!Number.isFinite(n[0])) return false; continue; }
        const [fi, cut, l, r] = n;
        if (n.length !== 4 || !Number.isInteger(fi) || fi < 0 || fi > 5 || !Number.isFinite(cut) || !Number.isInteger(l) || !Number.isInteger(r) || l <= i || r <= i || l >= t.length || r >= t.length) return false;
      }
    }
    return true;
  } catch { return false; }
}
