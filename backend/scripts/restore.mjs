// Restore a backup into place, safely.  node backend/scripts/restore.mjs <backup.sqlite> [--data data] [--db tarazu.sqlite] [--yes]
// STOP THE SERVER FIRST. The backup is integrity-checked and counted before anything is touched; the current database is KEPT (renamed), never deleted.
import fs from "node:fs"; import path from "node:path";
const sqlite = process.getBuiltinModule("node:sqlite");
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const backup = process.argv[2], dataDir = arg("--data", "data"), dbName = arg("--db", "tarazu.sqlite"), yes = process.argv.includes("--yes");
if (!backup || backup.startsWith("--") || !fs.existsSync(backup)) { console.error("usage: node backend/scripts/restore.mjs <backup.sqlite> [--data data] [--db tarazu.sqlite] [--yes]"); process.exit(2); }
const count = (db, t) => { try { return Number(db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c); } catch { return 0; } };
const b = new sqlite.DatabaseSync(backup, { readOnly: true });
const ok = b.prepare("PRAGMA integrity_check").get().integrity_check;
const facts = { integrity: ok, schema: Number(b.prepare("PRAGMA user_version").get().user_version), shops: count(b, "shops"), members: count(b, "members"), devices: count(b, "devices"), events: count(b, "events") };
b.close();
console.log("backup:", JSON.stringify(facts));
if (ok !== "ok") { console.error("the backup is damaged (integrity_check: " + ok + "). Nothing was changed."); process.exit(1); }
const live = path.join(dataDir, dbName);
if (fs.existsSync(live) && !yes) { console.error(`${live} exists. Re-run with --yes to replace it (the current file is kept as a .before-restore copy).`); process.exit(1); }
fs.mkdirSync(dataDir, { recursive: true });
if (fs.existsSync(live)) { const keep = `${live}.before-restore-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "")}`; fs.renameSync(live, keep); console.log("kept the current database as " + keep); }
for (const x of ["-wal", "-shm"]) if (fs.existsSync(live + x)) fs.renameSync(live + x, live + x + ".before-restore");
fs.copyFileSync(backup, live);
const r = new sqlite.DatabaseSync(live, { readOnly: true }); const again = { events: count(r, "events"), shops: count(r, "shops") }; r.close();
if (again.events !== facts.events || again.shops !== facts.shops) { console.error("restored file does not match the backup!"); process.exit(1); }
console.log(`restored ${facts.shops} shop(s), ${facts.events} event(s) into ${live}. Start the server; it upgrades the schema itself (with its own backup first) if needed.`);
