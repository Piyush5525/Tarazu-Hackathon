export const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
export const mean = (a: ArrayLike<number>) => (a.length ? sum(a) / a.length : 0);
export const sd = (a: ArrayLike<number>) => {
  if (a.length < 2) return 0;
  const m = mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2;
  return Math.sqrt(s / (a.length - 1));
};
export const isNonNeg = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
export const isNonNegInt = (x: unknown): x is number => isNonNeg(x) && Number.isInteger(x);

/** One-sided normal quantiles for a target service level (standard table). Linear between rows. */
const Z: [number, number][] = [[0.5, 0], [0.8, 0.8416], [0.85, 1.0364], [0.9, 1.2816], [0.95, 1.6449], [0.975, 1.96], [0.98, 2.0537], [0.99, 2.3263], [0.995, 2.5758], [0.999, 3.0902]];
export function zForService(p: number): number {
  if (!Number.isFinite(p) || p < 0.5 || p > 0.999) throw new Error("service level must be within [0.5, 0.999]");
  for (let i = 1; i < Z.length; i++) if (p <= Z[i][0]) { const [p0, z0] = Z[i - 1], [p1, z1] = Z[i]; return z0 + ((p - p0) / (p1 - p0)) * (z1 - z0); }
  return Z[Z.length - 1][1];
}
