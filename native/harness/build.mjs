// Bundle the harness with esbuild (shipped with tsx). node native/harness/build.mjs
import { build } from "esbuild";
await build({ entryPoints: ["native/harness/harness.ts"], bundle: true, outfile: "native/harness/www/harness.js", format: "iife", target: "es2020", platform: "browser", alias: { "@/lib/store": "./native/harness/stub-store.ts" }, logLevel: "info", minify: true });
