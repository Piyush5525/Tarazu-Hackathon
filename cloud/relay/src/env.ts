// The few Cloudflare types the relay uses, written out so the project type-checks without Cloudflare's packages.
export interface D1Result<T = Record<string, unknown>> { results: T[]; meta: { changes: number; rows_read?: number; rows_written?: number } }
export interface D1Statement { bind(...v: unknown[]): D1Statement; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<D1Result<T>>; run(): Promise<D1Result> }
export interface D1 { prepare(sql: string): D1Statement; batch<T = Record<string, unknown>>(s: D1Statement[]): Promise<D1Result<T>[]> }
export interface RateLimit { limit(o: { key: string }): Promise<{ success: boolean }> }

export interface Env {
  DB: D1;
  /** per network address, only for the open doors (new shop, find an invitation, ask to join) */ RL_OPEN?: RateLimit;
  /** per phone, for everything else */ RL_PHONE?: RateLimit;
  /** locked backups, in a database of their own; absent = no backups here */ VAULT?: D1;
  /** the most shops with a backup, and the most one shop may store */ MAX_VAULTS?: string; MAX_SHOP_BYTES?: string;
  /** the most shops this relay will hold */ MAX_ROOMS?: string;
  /** the most messages that may wait for one phone */ MAX_WAITING?: string;
  /** set to "1" only on a developer's computer: adds D1's own row counts to each answer */ SHOW_COST?: string;
}
export class Refuse extends Error { constructor(public status: number, public code: string, public extra: Record<string, unknown> = {}) { super(code); } }
