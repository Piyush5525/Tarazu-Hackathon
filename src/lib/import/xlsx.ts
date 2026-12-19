// Minimal, safe XLSX reader. Only worksheet XML, shared strings, workbook names and number formats are read.
// Formulas are ignored (cached <v> value only), macros / external links / images are never opened.
import { unzipSync } from "fflate";
import { ImportError, LIMITS, type Grid } from "./tabular";

const dec = new TextDecoder("utf-8");
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");
const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join("");

const colIndex = (ref: string) => { let n = 0; for (const c of /^[A-Z]+/.exec(ref)?.[0] ?? "A") n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };

/** Excel serial day -> ISO date using integer arithmetic only. */
export function serialToIso(serial: number): string {
  const days = Math.floor(serial) - (serial >= 60 ? 1 : 0); // Excel treats 1900 as a leap year
  const d = new Date(Date.UTC(1899, 11, 31 + days));
  return d.toISOString().slice(0, 10);
}
const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

export function readXlsx(bytes: Uint8Array): Grid[] {
  let total = 0;
  const want = (n: string) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => { if (!want(f.name)) return false; total += f.originalSize; if (total > LIMITS.xlsxUnzipped) throw new ImportError("too_big"); return true; } });
  } catch (e) { throw e instanceof ImportError ? e : new ImportError("corrupt"); }
  const get = (n: string) => (files[n] ? dec.decode(files[n]) : "");
  const wb = get("xl/workbook.xml");
  if (!wb) throw new ImportError("corrupt");
  const rels = new Map<string, string>();
  for (const m of get("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)) { const id = attr(m[0], "Id"), t = attr(m[0], "Target"); if (id && t) rels.set(id, t.replace(/^\/?(xl\/)?/, "xl/")); }
  const shared = [...get("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  // which cell styles are dates
  const custom = new Map<number, string>();
  const styles = get("xl/styles.xml");
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) { const id = attr(m[0], "numFmtId"), code = attr(m[0], "formatCode"); if (id && code) custom.set(+id, code); }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  const isDateStyle = [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => { const id = +(attr(m[0], "numFmtId") ?? 0); const code = custom.get(id); return BUILTIN_DATE.has(id) || (!!code && /[dmy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, "")) && !/[hs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, "").replace(/mm?/gi, ""))); });

  const grids: Grid[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unesc(attr(m[0], "name") ?? "Sheet"), rid = attr(m[0], "r:id") ?? attr(m[0], "id"), hidden = attr(m[0], "state");
    const path = rid ? rels.get(rid) : undefined;
    if (!path || hidden === "hidden" || hidden === "veryHidden" || !files[path]) continue;
    const rows: string[][] = [];
    for (const rm of get(path).matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      if (rows.length > LIMITS.rows) throw new ImportError("too_many_rows");
      const row: string[] = [];
      const rn = attr(rm[0], "r");
      if (rn) while (rows.length < +rn - 1) rows.push([]);
      for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(cm[1], "r"), type = attr(cm[1], "t"), s = attr(cm[1], "s");
        const body = cm[2] ?? "";
        let v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
        if (type === "s") v = shared[+v] ?? "";
        else if (type === "inlineStr") v = texts(body);
        else if (type === "b") v = v === "1" ? "TRUE" : "FALSE";
        else if (type === "e") v = "";
        else {
          v = unesc(v);
          if (s !== undefined && isDateStyle[+s] && /^\d+(\.\d+)?$/.test(v)) v = serialToIso(+v);
        }
        const idx = ref ? colIndex(ref) : row.length;
        if (idx >= LIMITS.cols) continue;
        while (row.length < idx) row.push("");
        row[idx] = v;
      }
      rows.push(row);
    }
    grids.push({ name, rows });
  }
  if (!grids.length) throw new ImportError("empty");
  return grids;
}
