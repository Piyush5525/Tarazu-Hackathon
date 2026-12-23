// B3.6.1: versioned request/response schema between the speech provider and a local ASR worker process (tools/asr/worker.py).
// The worker talks over stdin/stdout only. There is no port, no HTTP, no loopback socket.
import { z } from "zod";
import type { SpeechErrorCode } from "../contract";

export const WORKER_PROTOCOL = "tarazu.asr-worker/1";
export type EngineName = "faster_whisper" | "ort_ctc";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const file = z.object({ path: z.string().min(1).max(200), bytes: z.number().int().nonnegative(), sha256: hex }).strict();
const base = { v: z.literal(WORKER_PROTOCOL), id: z.string().min(1).max(64) };

export const RequestSchema = z.discriminatedUnion("op", [
  z.object({ ...base, op: z.literal("hello") }).strict(),
  z.object({ ...base, op: z.literal("load"), engine: z.enum(["faster_whisper", "ort_ctc"]), lang: z.enum(["hi", "bn", "en", "hinglish"]), dir: z.string().min(1), files: z.array(file).min(1).max(64), maxRssBytes: z.number().int().positive().optional(), config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}) }).strict(),
  z.object({ ...base, op: z.literal("transcribe"), lang: z.enum(["hi", "bn", "en", "hinglish"]), sampleRate: z.literal(16000), nSamples: z.number().int().positive(), samplesB64: z.string().min(1), context: z.string().max(1000).optional() }).strict(),
  z.object({ ...base, op: z.literal("unload") }).strict(),
  z.object({ ...base, op: z.literal("shutdown") }).strict(),
]);
export type WorkerRequest = z.infer<typeof RequestSchema>;
export type WorkerCancel = { v: typeof WORKER_PROTOCOL; id: string; op: "cancel"; target: string };

export const Timing = z.object({ preprocessMs: z.number(), inferMs: z.number(), decodeMs: z.number(), workerMs: z.number() }).strict();
const CODES = ["model_missing", "model_corrupt", "model_not_loaded", "low_memory", "manifest_invalid", "invalid_audio", "cancelled", "transcription_failed", "runtime_unavailable"] as const satisfies readonly SpeechErrorCode[];
export const ResponseSchema = z.union([
  z.object({ v: z.literal(WORKER_PROTOCOL), id: z.string().nullable(), ok: z.literal(false), code: z.enum(CODES), detail: z.string().default("") }).strict(),
  z.object({ v: z.literal(WORKER_PROTOCOL), id: z.string(), ok: z.literal(true), op: z.literal("hello"), env: z.object({ HF_HUB_OFFLINE: z.string().nullable(), HTTPS_PROXY: z.string().nullable(), HF_TOKEN: z.string().nullable() }).strict().optional(), python: z.string(), platform: z.string(), pid: z.number(), offline: z.literal(true), rssBytes: z.number().nullable(),
    engines: z.record(z.string(), z.object({ available: z.boolean(), version: z.string().nullable() }).passthrough()) }).strict(),
  z.object({ v: z.literal(WORKER_PROTOCOL), id: z.string(), ok: z.literal(true), op: z.literal("load"), loadMs: z.number(), rssBytes: z.number().nullable(), engine: z.string() }).strict(),
  z.object({ v: z.literal(WORKER_PROTOCOL), id: z.string(), ok: z.literal(true), op: z.literal("transcribe"), contextApplied: z.boolean().optional(), text: z.string(), /** B3.7.1: the decoder output before NFC/whitespace normalisation, when the engine reports it */ rawText: z.string().optional(), frontend: z.string().optional(), providerScore: z.object({ name: z.string(), value: z.number() }).nullable().optional(), timing: Timing, rssBytes: z.number().nullable(), audioMs: z.number() }).strict(),
  z.object({ v: z.literal(WORKER_PROTOCOL), id: z.string(), ok: z.literal(true), op: z.enum(["unload", "shutdown"]), rssBytes: z.number().nullable().optional() }).strict(),
]);
export type WorkerResponse = z.infer<typeof ResponseSchema>;
