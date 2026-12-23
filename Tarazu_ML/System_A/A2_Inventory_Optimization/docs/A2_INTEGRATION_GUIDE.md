# A2 integration guide (for the frontend / backend developer)

A2 is a pure TypeScript module. It does not touch the frontend and does not write events. Import from `Tarazu_ML/System_A/A2_Inventory_Optimization/src` (consider moving to `shared/core/stock/` at integration time; imports are relative).

```ts
import { createDefaultEngine } from ".../src/a1-default";
import { optimizeCatalogue, dateKey } from ".../src/index";
import { productInputFromLedger } from ".../src/ledger-bridge";

const engine = createDefaultEngine();           // once; validates both bundles
const book = project(events);                   // existing ledger projection
const asOf = dateKey(Date.now(), 330);          // shop's local day (India = 330 min)
const inputs = book.products.keys()
  .map(id => productInputFromLedger(book, id, Date.now(), { tzOffsetMin: 330, category: catOf(id), supplier: supplierOf(id), includeCost: role === "owner" }))
  .filter(Boolean);
const plan = optimizeCatalogue(inputs, { asOf, engine }, { budgetPaise: 500000, viewerRole: role });
```

## What the ledger already gives A2
Sales per day, price snapshots, current stock (and whether it is disputed), `costPaise`, low-stock mark.

## What the app must collect (the ledger has no such events)
| Needed | Field | If absent |
|---|---|---|
| Supplier lead time, past deliveries | `supplier.leadTimeDays` / `pastLeadTimesDays` | 3 days assumed, warning |
| Pack size, minimum order, pack price | `supplier.packSizeBase` / `moqBase` / `packCostPaise` | 1 / 0 / cost unknown |
| Product category for the trained model | `category` | statistics only |
| Batches and expiry | `batches[]` | one undated batch from the ledger |
| Purchase orders | `incoming[]` with `confirmed` | none |
| Customer reservations | `reservations[]` | none |
| g / ml products | `mlUnitBase` (base units per counted unit) | statistics only |
Suggested: a small `PURCHASE_ORDER` and `BATCH` event kind in the ledger later; until then store these in the app's local tables. **Open decision for the owner:** are sales in history inclusive of fulfilled reservations? Set `config.reservationsIncludedInForecast` accordingly (see A2_ALGORITHMS 5.3).

## Output contract
`CataloguePlan { asOf, plans: ProductPlan[], budget?, modelVersion, engineStatus }`. Each `ProductPlan` has every field requested in the brief: `productId`, `forecastDate`, `horizonDays`, `expectedDemand`, `forecastMethod`, `horizonMethod`, `currentStock`, `usableStock`, `confirmedIncoming`, `leadTimeDays`, `safetyStock`, `reorderPoint`, `targetInventory`, `recommendedQty`, `estimatedCostPaise`, `daysOfStockRemaining`, `stockStatus`, `priority`, `reasons[]`, `warnings[]`, `modelVersion`, plus `explanation`.

- `reasons[]` are `{code, params}`: **translate these through `useT()`** (`en`/`hi`/`bn`); `explanation` is an English convenience string only.
- `warnings[]` have `severity` (`info|warn|error`); show `error` ones (negative stock, disputed stock) before the number.
- All quantities are integer base units; money integer paise. Format with `inr()` / `qty()` from `shared/core/ledger/money`.

## UI rules (CLAUDE.md) to follow when a screen is built
Read-back before saving; a Listen button on each recommendation; big green "order" / red "skip"; **A2 never places an order**, the person confirms. Show "estimate" wherever `safetyStockBasis` is a buffer/mark estimate or `forecastMethod` starts with `a1-` ("tested on practice data").

## Roles
Call with `viewerRole: "helper"` for a helper device, or never ship `packCostPaise`/budget to it. `includeCost: false` in the bridge keeps cost out of the input as well.

## Offline and size
No network use; assets are static imports (~239 KB minified, 88 KB gzip). Keep `fixtures.json` and the CSV reports out of the app bundle.

## Config
`DEFAULT_CONFIG` in `src/config.ts`; every assumption (default lead time 3 d, review 7 d, buffer 3 d, service levels, overstock 45 d, ML range limits) is there and labelled. Override by passing `config` in `RunContext` and to `createDefaultEngine(config)`.

## Commands
`npm run test:a2` · `npm run sim:a2` · `npm run bench:a2` · `npm run example:a2`
