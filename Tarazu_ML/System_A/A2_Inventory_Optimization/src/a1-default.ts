// Wires the shipped A1 exports (V2 bundle + inference module, V1 forest) into an engine. Static imports only:
// the bundler inlines ~205 KB of JSON; nothing is fetched at run time.
import { createForecastEngine } from "./a1-adapter";
import { DEFAULT_CONFIG } from "./config";
import type { ForecastCache } from "../../shared/forecast-cache";
import type { A2Config, ForecastEngine } from "./types";
import v2Bundle from "../../A1_Demand_Forecasting/V2/extracted/bundle.json";
import { predict } from "../../A1_Demand_Forecasting/V2/extracted/forecast.mjs";
import v1Bundle from "../../A1_Demand_Forecasting/V1/extracted/experiment.json";
import { forecast as v1Forecast } from "../../A1_Demand_Forecasting/V1/extracted/systemA.mjs";

/** `cache`: omit for a private cache owned by this engine, pass your own to share it, or `false` to switch memoisation off (for measuring) */
export function createDefaultEngine(config: A2Config = DEFAULT_CONFIG, extra: { cache?: ForecastCache | false } = {}): ForecastEngine {
  return createForecastEngine({ v2: { bundle: v2Bundle, predict }, v1: { bundle: v1Bundle, forecast: v1Forecast }, config, cache: extra.cache });
}
