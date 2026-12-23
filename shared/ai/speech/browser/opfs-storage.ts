// Language-pack storage on the phone: the browser's Origin Private File System (OPFS), used from the speech Web Worker.
// Files are written with sync access handles (in place, no copy per chunk), which exist only inside a dedicated worker.
// Nothing here goes to the network. The PackManager on top of this verifies every file's SHA-256 before a model is ever loaded.
import type { PackStorage } from "../packs";

type SyncHandle = { getSize(): number; read(b: Uint8Array, o: { at: number }): number; write(b: Uint8Array, o: { at: number }): number; truncate(n: number): void; flush(): void; close(): void };
type FileH = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncHandle>; move?(dir: FileSystemDirectoryHandle, name: string): Promise<void> };
type DirH = FileSystemDirectoryHandle & { entries(): AsyncIterableIterator<[string, FileSystemHandle]> };

const parts = (p: string) => p.split("/").filter(Boolean);

export class OpfsPackStorage implements PackStorage {
  private rootP: Promise<DirH> | null = null;
  /** `base`: the folder under the origin's private root that holds packs and staging (kept apart from anything else the app stores) */
  constructor(private base = "tarazu-speech", private nav: { storage: StorageManager } = navigator) {}
  private root(): Promise<DirH> {
    return (this.rootP ??= (async () => (await (await this.nav.storage.getDirectory()).getDirectoryHandle(this.base, { create: true })) as DirH)());
  }
  private async dir(segs: string[], create: boolean): Promise<DirH | null> {
    let d = await this.root();
    for (const s of segs) { try { d = (await d.getDirectoryHandle(s, { create })) as DirH; } catch { return null; } }
    return d;
  }
  private async file(path: string, create: boolean): Promise<FileH | null> {
    const p = parts(path), name = p.pop(); if (!name) return null;
    const d = await this.dir(p, create); if (!d) return null;
    try { return (await d.getFileHandle(name, { create })) as FileH; } catch { return null; }
  }

  async freeBytes(): Promise<number> {
    const e = await this.nav.storage.estimate();
    return Math.max(0, (e.quota ?? 0) - (e.usage ?? 0));
  }
  async size(path: string): Promise<number | null> { const f = await this.file(path, false); if (!f) return null; try { return (await f.getFile()).size; } catch { return null; } }
  async read(path: string, start: number, end: number): Promise<Uint8Array> {
    const f = await this.file(path, false); if (!f) throw new Error("missing " + path);
    return new Uint8Array(await (await f.getFile()).slice(start, end).arrayBuffer());
  }
  private async withHandle<T>(path: string, fn: (h: SyncHandle) => T): Promise<T> {
    const f = await this.file(path, true); if (!f) throw new Error("cannot create " + path);
    const h = await f.createSyncAccessHandle();
    try { const r = fn(h); h.flush(); return r; } finally { h.close(); }
  }
  async write(path: string, bytes: Uint8Array): Promise<void> { await this.withHandle(path, (h) => { h.truncate(0); h.write(bytes, { at: 0 }); }); }
  async append(path: string, bytes: Uint8Array): Promise<void> {
    await this.withHandle(path, (h) => { const at = h.getSize(), n = h.write(bytes, { at }); if (n !== bytes.length) throw new Error(`short write ${n}/${bytes.length}`); });
  }
  async remove(path: string): Promise<void> {
    const p = parts(path), name = p.pop(); if (!name) return;
    const d = await this.dir(p, false); if (!d) return;
    try { await d.removeEntry(name, { recursive: true }); } catch { /* missing is fine */ }
  }
  async exists(path: string): Promise<boolean> {
    const p = parts(path), name = p.pop(); if (!name) return false;
    const d = await this.dir(p, false); if (!d) return false;
    try { await d.getFileHandle(name); return true; } catch { /* not a file */ }
    try { await d.getDirectoryHandle(name); return true; } catch { return false; }
  }
  /** Moves every file of `from` into `to`, with `manifest.json` LAST, then deletes `from`. The pack manager treats a pack as installed only
   *  when its manifest is present, so an interruption half-way leaves a pack that reads as not installed (never a half pack that loads). */
  async rename(from: string, to: string): Promise<void> {
    const src = await this.dir(parts(from), false);
    if (!src) { const f = await this.file(from, false); if (!f) return; await this.moveFile(f, to); return; }
    const files: [string, FileH][] = [];
    const walk = async (d: DirH, rel: string) => { for await (const [n, h] of d.entries()) { if (h.kind === "directory") await walk(h as DirH, rel + n + "/"); else files.push([rel + n, h as FileH]); } };
    await walk(src, "");
    files.sort((a, b) => Number(a[0] === "manifest.json") - Number(b[0] === "manifest.json"));
    for (const [rel, h] of files) await this.moveFile(h, `${to}/${rel}`);
    await this.remove(from);
  }
  private async moveFile(h: FileH, to: string) {
    const p = parts(to), name = p.pop()!, d = await this.dir(p, true); if (!d) throw new Error("cannot create " + to);
    if (h.move) { await h.move(d, name); return; }
    // older engines without move(): copy then delete (still manifest-last, so still never a half pack)
    const blob = await h.getFile(), target = (await d.getFileHandle(name, { create: true })) as FileH, sh = await target.createSyncAccessHandle();
    try { sh.truncate(0); const CH = 1 << 22; for (let s = 0; s < blob.size; s += CH) sh.write(new Uint8Array(await blob.slice(s, Math.min(blob.size, s + CH)).arrayBuffer()), { at: s }); sh.flush(); } finally { sh.close(); }
  }
  /** whole file as one buffer (model loading) */
  async readAll(path: string): Promise<Uint8Array> { const f = await this.file(path, false); if (!f) throw new Error("missing " + path); return new Uint8Array(await (await f.getFile()).arrayBuffer()); }
}
