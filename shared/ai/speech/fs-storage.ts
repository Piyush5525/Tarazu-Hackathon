// Node file-system PackStorage: for the local shop server or a desktop tool. Not importable from browser code. Real, tested against a temp directory.
import fs from "node:fs/promises";
import path from "node:path";
import type { PackStorage } from "./packs";

export class NodeFsPackStorage implements PackStorage {
  constructor(private root: string, private freeBytesFn?: () => Promise<number>) {}
  private p(rel: string) { const full = path.resolve(this.root, rel); if (full !== path.resolve(this.root) && !full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("path escapes the pack folder"); return full; }
  async freeBytes() { if (this.freeBytesFn) return this.freeBytesFn(); const s = await (fs as unknown as { statfs: (p: string) => Promise<{ bavail: number; bsize: number }> }).statfs(await this.existing()); return s.bavail * s.bsize; }
  private async existing() { await fs.mkdir(this.root, { recursive: true }); return this.root; }
  async size(rel: string) { try { return (await fs.stat(this.p(rel))).size; } catch { return null; } }
  async read(rel: string, start: number, end: number) { const h = await fs.open(this.p(rel), "r"); try { const b = new Uint8Array(end - start); const { bytesRead } = await h.read(b, 0, b.length, start); return b.slice(0, bytesRead); } finally { await h.close(); } }
  async write(rel: string, bytes: Uint8Array) { const f = this.p(rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, bytes); }
  async append(rel: string, bytes: Uint8Array) { const f = this.p(rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.appendFile(f, bytes); }
  async remove(rel: string) { await fs.rm(this.p(rel), { recursive: true, force: true }); }
  async rename(from: string, to: string) { const t = this.p(to); await fs.mkdir(path.dirname(t), { recursive: true }); await fs.rm(t, { recursive: true, force: true }); await fs.rename(this.p(from), t); }
  async exists(rel: string) { try { await fs.stat(this.p(rel)); return true; } catch { return false; } }
}
