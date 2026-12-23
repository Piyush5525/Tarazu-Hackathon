// B3.6.1: the Node transport for the local worker. Node/desktop only. It spawns `python tools/asr/worker.py` with a minimal environment:
// no proxy variables, no tokens, offline flags set, no stdio inheritance. It opens no socket.
import { spawn } from "node:child_process";
import readline from "node:readline";
import type { WorkerHandle, WorkerSpawner } from "./worker-provider";

const KEEP = ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "LANG", "LC_ALL", "PYTHONPATH", "VIRTUAL_ENV"];
export function nodeWorkerSpawner(o: { python?: string; script: string; extraEnv?: Record<string, string> }): WorkerSpawner {
  return (): WorkerHandle => {
    const env: Record<string, string | undefined> = {}; for (const k of KEEP) if (process.env[k] !== undefined) env[k] = process.env[k]!;
    Object.assign(env, { PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_DATASETS_OFFLINE: "1", ...(o.extraEnv ?? {}) });
    const cp = spawn(o.python ?? (process.platform === "win32" ? "python" : "python3"), [o.script], { stdio: ["pipe", "pipe", "pipe"], env: env as NodeJS.ProcessEnv, windowsHide: true });
    const lines: ((l: string) => void)[] = [], exits: ((c: number | null) => void)[] = [];
    readline.createInterface({ input: cp.stdout }).on("line", (l) => lines.forEach((f) => f(l)));
    cp.stderr.on("data", () => { /* diagnostics are not logged: they can contain file paths */ });
    cp.stdin.on("error", () => { /* the exit handler reports it */ });
    cp.on("error", () => exits.forEach((f) => f(null))); cp.on("exit", (c) => exits.forEach((f) => f(c)));
    return { pid: cp.pid, send: (l) => { cp.stdin.write(l + "\n"); }, onLine: (f) => lines.push(f), onExit: (f) => exits.push(f), kill: () => { try { cp.kill("SIGKILL"); } catch { /* gone */ } } };
  };
}
