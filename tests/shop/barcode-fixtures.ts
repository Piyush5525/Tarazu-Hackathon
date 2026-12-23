// Generates barcode images for tests with the zxing writer (a test-time tool; the shipped app only READS barcodes).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { writeBarcode } from "zxing-wasm/full";
import type { Engine, Frame } from "@/core/shop/scanner";
import { zxingEngine } from "@/core/shop/scanner";

export const WASM = path.resolve(import.meta.dirname, "../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm");
export const wasmBinary = () => { const b = fs.readFileSync(WASM); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
export const engine = (): Engine => zxingEngine(() => import("zxing-wasm/reader") as never, { binary: wasmBinary() });

export async function toFrame(png: Buffer | Uint8Array): Promise<Frame> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
}
export async function barcodePng(format: string, text: string, scale = 4): Promise<Buffer> {
  const r = await writeBarcode(text, { format: format as never, scale, withQuietZones: true });
  if (!r.image) throw new Error("writer failed: " + r.error);
  return Buffer.from(await r.image.arrayBuffer());
}
export const frameOf = async (format: string, text: string, scale = 4) => toFrame(await barcodePng(format, text, scale));

/** put an image on a larger noisy canvas (a barcode seen from a distance, like a real shelf photo) */
export async function onCanvas(png: Buffer, w: number, h: number, left: number, top: number, o: { blur?: number; rotate?: number; contrast?: number } = {}): Promise<Frame> {
  let img = sharp(png);
  if (o.rotate) img = img.rotate(o.rotate, { background: "#ffffff" });
  const inner = await img.png().toBuffer();
  let c = sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 190, b: 170 } } }).composite([{ input: inner, left, top }]);
  if (o.blur) c = c.blur(o.blur);
  if (o.contrast) c = c.linear(o.contrast, 100 * (1 - o.contrast));
  return toFrame(await c.png().toBuffer());
}
