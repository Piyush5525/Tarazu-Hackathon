// Stitches the overlapping 366-day windows stored in the A1 V2 fixtures into longer real daily series.
// Output: examples/a1-fixture-series.json. Source: SmartMart practice dataset (Kaggle, MIT); real-world provenance UNVERIFIED.
import fs from "node:fs";
const fx = JSON.parse(fs.readFileSync(new URL("../../A1_Demand_Forecasting/V2/extracted/fixtures.json", import.meta.url), "utf8"));
const rows = fx.filter((r) => r[0] === "annual_30");            // one row per (series, forecast day)
const days = [...new Set(rows.map((r) => r[4]))].sort();
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const last = days[days.length - 1];
const lastRows = rows.filter((r) => r[4] === last);
const out = [];
for (const lr of lastRows) {
  // walk backwards: find the row at each earlier day whose window agrees with the stitched series on the overlap
  let series = lr[1].slice(), start = addDays(last, -366);
  for (const d of days.slice(0, -1).reverse()) {
    const cand = rows.filter((r) => r[4] === d && r[3] === lr[3]);
    const shift = (Date.parse(last) - Date.parse(d)) / 864e5;      // days between window ends
    const matches = cand.filter((r) => r[1].slice(shift).every((v, i) => v === lr[1][i]));
    if (matches.length > 1) throw new Error("ambiguous stitch at " + d);
    if (matches.length === 0) continue; // this series was not sampled on that date
    const wStart = addDays(d, -366), n = Math.round((Date.parse(start) - Date.parse(wStart)) / 864e5);
    if (n > 0) { series = matches[0][1].slice(0, n).concat(series); start = wStart; }
  }
  out.push({ category: lr[3], start, units: series, prices28: lr[2] });
}
const lens = out.map((s) => s.units.length);
console.log("series", out.length, "lengths", [...new Set(lens)].join(","), "start", out[0]?.start, "end", addDays(out[0].start, out[0].units.length - 1));
fs.writeFileSync(new URL("../examples/a1-fixture-series.json", import.meta.url), JSON.stringify({
  note: "Derived from A1 V2 fixtures.json (SmartMart Indian Supermarket dataset, Kaggle, MIT, Divyanshi Sen). Real-world provenance UNVERIFIED. Practice data only.",
  series: out }));
