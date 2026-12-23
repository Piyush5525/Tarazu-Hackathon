// Browser wiring for the worker: `new Worker(new URL("./worker-entry.ts", import.meta.url), { type: "module" })`. No UI, no DOM.
import { createDefaultEngine } from "../A2_Inventory_Optimization/src/a1-default";
import { createLiveHandler, type FromWorker, type ToWorker } from "./worker";

const scope = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((e: { data: ToWorker }) => void) | null };
const handle = createLiveHandler((m) => scope.postMessage(m), () => createDefaultEngine());
scope.onmessage = (e) => handle(e.data);
