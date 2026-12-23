// Camera lifecycle as a small state machine. No DOM here: the browser adapter (navigator.mediaDevices) is injected, so the rules are testable.
// Rules: the camera runs only while the scan screen is visible and in the foreground; every way out releases the hardware; a failure is a state, not an exception.
export type CameraState = "idle" | "starting" | "scanning" | "paused" | "denied" | "unavailable" | "in_use" | "error";
export interface CameraStream { stop(): void; setTorch?(on: boolean): Promise<void>; readonly torchSupported?: boolean }
export interface CameraAdapter { open(o: { facing: "environment" | "user"; ideal: { width: number; height: number } }): Promise<CameraStream> }
export class CameraController {
  state: CameraState = "idle"; torch = false; detail = "";
  private stream: CameraStream | null = null; private token = 0; private listeners = new Set<(s: CameraState) => void>();
  constructor(private cam: CameraAdapter, private ideal = { width: 1280, height: 720 }) {}
  on(fn: (s: CameraState) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private set(s: CameraState, d = "") { this.state = s; this.detail = d; for (const l of this.listeners) l(s); }
  get active() { return this.state === "scanning"; }
  async start() {
    if (this.state === "starting" || this.state === "scanning") return;
    const t = ++this.token; this.set("starting");
    try {
      const s = await this.cam.open({ facing: "environment", ideal: this.ideal });
      if (t !== this.token) { s.stop(); return; } // stopped while the permission dialog was open: release at once
      this.stream = s; this.set("scanning");
    } catch (e) {
      const n = (e as { name?: string })?.name ?? "";
      this.set(n === "NotAllowedError" || n === "SecurityError" ? "denied" : n === "NotFoundError" || n === "OverconstrainedError" ? "unavailable" : n === "NotReadableError" ? "in_use" : "error", n);
    }
  }
  private release() { this.token++; try { this.stream?.stop(); } finally { this.stream = null; this.torch = false; } }
  stop() { this.release(); if (this.state !== "denied" && this.state !== "unavailable") this.set("idle"); }
  /** page hidden, screen locked, app switched: give the camera back; resume() reopens it */
  pause() { if (this.state === "scanning" || this.state === "starting") { this.release(); this.set("paused"); } }
  async resume() { if (this.state === "paused") await this.start(); }
  onVisibility(hidden: boolean) { return hidden ? this.pause() : this.resume(); }
  async setTorch(on: boolean) { if (!this.stream?.setTorch) return false; try { await this.stream.setTorch(on); this.torch = on; return true; } catch { return false; } }
}
