export const A3_VERSION = "a3-1.0.0";

export type ThresholdId = "6m" | "3m" | "30d" | "15d" | "7d" | "1d" | "expired";
export interface ThresholdDef { id: ThresholdId; unit: "month" | "day" | "expired"; n: number; severity: "info" | "notice" | "warning" | "urgent" | "critical" | "expired" }

export interface A3Config {
  /** reminder levels, mildest first; the batch is on the tightest level whose date has been reached */
  thresholds: ThresholdDef[];
  /** stock past its best-before date (but not its expiry): block = unsellable, review = held until the owner decides, allow = sellable with a warning */
  afterBestBefore: "block" | "review" | "allow";
  /** longest demand path built for batch projection, days */
  maxPathDays: number;
  /** most products must show an expiry date; if false, a missing date is only an info note */
  expiryRequired: boolean;
  /** a proposed order may expect to leave at most this share unsold at its expiry */
  orderUnsoldTolerance: number;
  /** share of shelf life kept back as a selling margin when sizing an order */
  shelfMargin: number;
  /** days: unsold units with this much time left are shown for a promotion review */
  promotionReviewDays: number;
}
export const DEFAULT_A3: A3Config = {
  thresholds: [
    { id: "6m", unit: "month", n: 6, severity: "info" }, { id: "3m", unit: "month", n: 3, severity: "notice" },
    { id: "30d", unit: "day", n: 30, severity: "warning" }, { id: "15d", unit: "day", n: 15, severity: "warning" },
    { id: "7d", unit: "day", n: 7, severity: "urgent" }, { id: "1d", unit: "day", n: 1, severity: "critical" },
    { id: "expired", unit: "expired", n: 0, severity: "expired" },
  ],
  afterBestBefore: "review", maxPathDays: 90, expiryRequired: true, orderUnsoldTolerance: 0.1, shelfMargin: 0.2, promotionReviewDays: 15,
};
