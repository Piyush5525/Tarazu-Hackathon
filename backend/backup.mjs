// Consistent snapshots of the shop database (SQLite VACUUM INTO: safe while phones sync), pruned to the newest N.
// The shop computer holds the only shared copy of the book, so it is backed up automatically (see server.mjs) and by hand: node backend/scripts/backup.mjs
import fs from "node:fs"; import path from "node:path";
const sqlite = process.getBuiltinModule("node:sqlite");

export function backupDb(dataDir, dbName = "tarazu.sqlite", keep = 14, now = new Date()) {
  const src = path.join(dataDir, dbName);
  if (!fs.existsSync(src)) return null;                       // nothing created yet
  const dir = path.join(dataDir, "backups"); fs.mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");   // 20261220-181500
  const dest = path.join(dir, `${path.basename(dbName, ".sqlite")}-${stamp}.sqlite`);
  if (fs.existsSync(dest)) return dest;                       // already taken this second
  const db = new sqlite.DatabaseSync(src);
  try { db.exec("PRAGMA busy_timeout = 5000"); db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`); } finally { db.close(); }
  const mine = fs.readdirSync(dir).filter((f) => f.startsWith(path.basename(dbName, ".sqlite") + "-") && f.endsWith(".sqlite")).sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - keep))) fs.rmSync(path.join(dir, old));
  return dest;
}
