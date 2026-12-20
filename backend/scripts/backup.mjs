// Manual backup:  node backend/scripts/backup.mjs        (uses TARAZU_DATA_DIR, default ./data)
// Restore:        stop the server, copy a file from data/backups/ over data/tarazu.sqlite (delete tarazu.sqlite-wal and -shm first), start the server.
import { backupDb } from "../backup.mjs";
const dir = process.env.TARAZU_DATA_DIR || "data";
const out = backupDb(dir, process.env.TARAZU_DB || "tarazu.sqlite", Number(process.env.TARAZU_BACKUP_KEEP || 14));
console.log(out ? `backup written: ${out}` : `no database in ${dir} yet; nothing to back up`);
