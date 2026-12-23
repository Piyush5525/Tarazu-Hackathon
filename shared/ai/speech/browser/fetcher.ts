// Range downloader for language packs. It fetches ONLY from the URL the manifest names, resolved against the app's own origin (the shop
// computer, or wherever this app is served from). It never sends audio, text or ledger data: a GET with a Range header, nothing else.
import { SpeechError } from "../contract";
import type { Fetcher } from "../packs";

export function httpRangeFetcher(o: { base: string; fetch?: typeof fetch; sameOriginOnly?: boolean }): Fetcher {
  const f = o.fetch ?? fetch, base = new URL(o.base);
  return async (file, range, signal) => {
    if (!file.url) throw new SpeechError("manifest_invalid", `${file.path} has no download address`);
    const url = new URL(file.url, base);
    if ((o.sameOriginOnly ?? true) && url.origin !== base.origin) throw new SpeechError("manifest_invalid", "a language pack may only be downloaded from this app's own server");
    const want = range.end - range.start;
    let r: Response;
    try { r = await f(url, { headers: { range: `bytes=${range.start}-${range.end - 1}` }, cache: "no-store", credentials: "omit", signal }); }
    catch (e) { if ((e as Error).name === "AbortError") throw new SpeechError("cancelled", "download cancelled"); throw new SpeechError("network_unavailable", "could not reach the shop server for the language pack"); }
    if (r.status === 404) throw new SpeechError("model_missing", `${file.path} is not on the server`);
    if (r.status !== 206 && !(r.status === 200 && range.start === 0 && range.end === file.bytes)) throw new SpeechError("download_interrupted", `server answered ${r.status} to a range request`);
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length !== want) throw new SpeechError("download_interrupted", `${file.path}: got ${b.length} of ${want} bytes`);
    return b;
  };
}
