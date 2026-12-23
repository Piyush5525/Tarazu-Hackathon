import { defineConfig } from "vitest/config";
import path from "node:path";

const r = (p: string) => path.resolve(import.meta.dirname, p);
export default defineConfig({
  test: { include: ["tests/**/*.test.ts", "Tarazu_ML/**/tests/**/*.test.ts"] },
  // specific aliases first: the shared and backend code does not live under frontend/src
  resolve: { alias: [
    { find: /^@\/core\//, replacement: r("shared/core") + "/" },
    { find: /^@\/ai\//, replacement: r("shared/ai") + "/" },
    { find: /^@\/backend\//, replacement: r("backend/src") + "/" },
    { find: /^@\//, replacement: r("frontend/src") + "/" },
  ] },
});
