export const A4_VERSION = "a4-1.0.0";

export interface A4Config {
  /** ABC cumulative revenue boundaries, basis points (8000 = 80%). A is cumulative-before < a, B < b, C the rest */
  abcA: number; abcB: number;
  /** a product is provisional in ABC/XYZ/FSN when listed for fewer days than this share of the window */
  provisionalShare: number;
  /** XYZ coefficient of variation limits, basis points: X <= x, Y <= y, else Z */
  xyzX: number; xyzY: number;
  /** minimum eligible observations (open, observed days) for a confident XYZ label */
  xyzMinDays: number;
  /** above this share of zero-demand days demand is intermittent and weekly totals are used */
  intermittentZeroShare: number; xyzMinWeeks: number;
  /** FSN */
  fsnMinListedDays: number; fsnMinInStockDays: number; fsnNonMovingInStockDays: number; fsnFastPercentile: number; fsnMinPeers: number;
  /** a day with zero sales is a genuine zero only if the product was in stock at least this share of the day */
  genuineZeroMinInStock: number;
  /** product-days below this in-stock share are left out of 'lowest selling' lists */
  lowestMinExposure: number;
  /** a shop-wide empty day counts as not open */
  noActivityIsClosed: boolean;
  /** metrics */
  excessCoverDays: number; understockCoverDays: number; velocityWindowDays: number; minCostCoverageBps: number; lowMarginBps: number;
  /** helper sees revenue and units (as the app already shows), never cost, profit or margin */
  helperSeesRevenue: boolean;
  /** if no costed receipt exists, may today's master cost stand in? Off: it would rewrite history */
  allowCurrentCostFallback: boolean;
  /** local time zone as minutes east of UTC (India 330) */
  tzOffsetMin: number;
}
export const DEFAULT_A4: A4Config = {
  abcA: 8000, abcB: 9500, provisionalShare: 0.5,
  xyzX: 5000, xyzY: 10000, xyzMinDays: 28, intermittentZeroShare: 0.5, xyzMinWeeks: 8,
  fsnMinListedDays: 28, fsnMinInStockDays: 10, fsnNonMovingInStockDays: 45, fsnFastPercentile: 0.75, fsnMinPeers: 5,
  genuineZeroMinInStock: 0.9, lowestMinExposure: 0.5, noActivityIsClosed: true,
  excessCoverDays: 45, understockCoverDays: 7, velocityWindowDays: 14, minCostCoverageBps: 9000, lowMarginBps: 1000,
  helperSeesRevenue: true, allowCurrentCostFallback: false, tzOffsetMin: 330,
};
