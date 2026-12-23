import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";
// The dev server gets its own folder: sharing one let `npm run dev` delete the build the shop server was serving.
// TARAZU_DIST overrides it, so a second production build can live beside the first.
/** @param {string} phase @returns {import("next").NextConfig} */
export default function config(phase) {
  const distDir = process.env.TARAZU_DIST || (phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next");
  // externalDir: the app imports pure TypeScript from ../shared and server code from ../backend/src.
  // Cross-origin isolation lets the on-device speech model use several CPU threads (WebAssembly threads need SharedArrayBuffer).
  // The app loads nothing from other origins, so these headers change nothing else; without them voice still works on one thread.
  const isolation = [{ key: "Cross-Origin-Opener-Policy", value: "same-origin" }, { key: "Cross-Origin-Embedder-Policy", value: "require-corp" }];
  return { reactStrictMode: true, devIndicators: false, distDir, experimental: { externalDir: true }, headers: async () => [{ source: "/:path*", headers: isolation }] };
}
