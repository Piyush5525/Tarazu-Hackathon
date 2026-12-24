// What would the internet part cost for N shops? Per-shop numbers come from `npm run bench:relay` (measured on 24 Dec 2026); prices from
// Cloudflare's documents of the same day. Everything beyond the measured sizes is a projection, not a promise.   npm run cost
const RUPEES = Number(process.env.RUPEES ?? 97); // assumed. Latest dated figure found: 96.47 on 20 July 2026
const DAY = { "2 phones, 50 sales": [1157, 3574, 748, 58], "3 phones, 200 sales": [3832, 11468, 4270, 384], "5 phones, 500 sales": [10122, 29306, 17000, 2130] }; // requests, rows read, rows written, KB of letters kept
const CPU_MS = 3; // ASSUMED per request on Cloudflare; on this computer the whole handler took 0.1 ms of processor time
const over = (n, free, price) => Math.max(0, n - free) * price, usd = (n) => "$" + n.toFixed(2), inr = (n) => "Rs " + Math.round(n * RUPEES).toLocaleString("en-IN");
console.log("FREE PLAN, how many shops fit (all phones open 12 hours a day):");
for (const [k, [q, r, w, kb]] of Object.entries(DAY)) console.log(`  ${k}: requests ${Math.floor(1e5 / q)}, rows read ${Math.floor(5e6 / r)}, rows written ${Math.floor(1e5 / w)}, letters stored ${Math.floor(500_000 / (kb * 30))}  -> ${Math.floor(Math.min(1e5 / q, 5e6 / r, 1e5 / w, 500_000 / (kb * 30)))}`);
for (const [k, [q, r, w, kb]] of Object.entries(DAY)) {
  console.log(`\nPAID PLAN, ${k}, per month\n  shops   | base  requests  processor  rows read  rows written  letters  backups | total     in rupees   a shop`);
  for (const n of [10, 100, 1000, 10_000, 100_000]) {
    const m = n * 30, gbMail = n * kb * 30 / 1e6, gbVault = n * 10 / 1000, inc = Math.max(0, 5 - gbMail); // backups counted at their highest allowed size, 10 MB a shop
    const c = [5, over(m * q, 10e6, 0.3e-6), over(m * q * CPU_MS, 30e6, 0.02e-6), over(m * r, 25e9, 0.001e-6), over(m * w, 50e6, 1e-6), over(gbMail, 5, 0.75), over(gbVault, inc, 0.75)], t = c.reduce((a, b) => a + b, 0);
    console.log(`  ${String(n).padEnd(8)}| ${c.map((x) => usd(x).padStart(9)).join(" ")} | ${usd(t).padStart(9)} ${inr(t).padStart(13)}  Rs ${(t * RUPEES / n).toFixed(2)}`);
  }
}
