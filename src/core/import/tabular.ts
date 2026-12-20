// Reads CSV / TSV / XLSX bytes into plain string grids. Nothing is executed: formulas are never evaluated (only the cached value is read),
// macros and external links are ignored, and size / row limits fail with a recoverable code instead of freezing a cheap phone.
import { asciiDigits } from "@/core/ledger/money";

export type Grid = { name: string; rows: string[][] };
export type ImportErrorCode = "too_big" | "too_many_rows" | "empty" | "unsupported_xls" | "corrupt" | "unsupported";
export class ImportError extends Error { constructor(public code: ImportErrorCode, msg?: string) { super(msg ?? code); } }

export const LIMITS = { fileBytes: 15 * 1024 * 1024, xlsxUnzipped: 60 * 1024 * 1024, rows: 50_000, cols: 60 };

/** UTF-8 (with or without BOM), UTF-16 with BOM, else Windows-1252: what Excel "CSV" files from Indian shops usually are. */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder("utf-8").decode(b.subarray(3));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
}

export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ",", bestScore = -1;
  for (const d of [",", "\t", ";", "|"]) {
    const counts = lines.map((l) => { let n = 0, q = false; for (const c of l) { if (c === '"') q = !q; else if (c === d && !q) n++; } return n; });
    const mode = counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)] ?? 0;
    const consistent = counts.filter((c) => c === mode).length;
    const score = mode > 0 ? mode * 10 + consistent : 0;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/** RFC-4180-ish: quotes, doubled quotes, newlines inside quotes. */
export function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const push = () => { row.push(cell); cell = ""; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === delim) push();
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; push(); rows.push(row); row = []; if (rows.length > LIMITS.rows + 1) throw new ImportError("too_many_rows"); }
    else cell += c;
  }
  if (cell !== "" || row.length) { push(); rows.push(row); }
  return rows;
}

const clean = (rows: string[][]) =>
  rows.map((r) => r.slice(0, LIMITS.cols).map((c) => asciiDigits(c.replace(/^\uFEFF/, "").trim()))).filter((r) => r.some((c) => c !== ""));

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);

/** Sniffs content, not the file extension. XLSX is loaded lazily so the first screen never pays for it. */
export async function readTabular(fileName: string, bytes: Uint8Array): Promise<Grid[]> {
  if (bytes.length > LIMITS.fileBytes) throw new ImportError("too_big");
  if (!bytes.length) throw new ImportError("empty");
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) throw new ImportError("unsupported_xls", "legacy .xls: open it in Excel or Google Sheets and save as .xlsx or .csv");
  let grids: Grid[];
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const { readXlsx } = await import("./xlsx");
    grids = readXlsx(bytes);
  } else {
    if (bytes.subarray(0, 4096).includes(0) && !(bytes[0] === 0xff || bytes[0] === 0xfe)) throw new ImportError("unsupported");
    const text = decodeText(bytes);
    grids = [{ name: fileName.replace(/\.[^.]+$/, "") || "Sheet1", rows: parseDelimited(text, detectDelimiter(text)) }];
  }
  const out = grids.map((g) => ({ name: g.name, rows: clean(g.rows) })).filter((g) => g.rows.length);
  if (!out.length) throw new ImportError("empty");
  if (out.some((g) => g.rows.length > LIMITS.rows)) throw new ImportError("too_many_rows");
  return out;
}
