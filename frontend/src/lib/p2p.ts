"use client";
// A direct phone-to-phone link (WebRTC data channel). No server, no internet, no STUN: both phones must be on the same Wi-Fi or
// one phone's hotspot. The two "connect codes" (offer, answer) are the whole handshake and are shown as text / QR and scanned.
import { decodeSignal, encodeSignal, Reassembler, toFrames, type Signal } from "@/core/ledger/frames";
import type { HubReply, HubRequest } from "@/core/ledger/hub";

type Wire = { k: "req"; id: string; body: HubRequest } | { k: "res"; id: string; body: HubReply } | { k: "poke" };
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const CFG: RTCConfiguration = { iceServers: [] };

export type LinkState = "connecting" | "open" | "closed";

export class PeerLink {
  state: LinkState = "connecting";
  /** owner side: answer a helper's request */
  onRequest?: (req: HubRequest) => Promise<HubReply>;
  /** helper side: the owner says "new entries, come and get them" */
  onPoke?: () => void;
  onState?: (s: LinkState) => void;
  private pc: RTCPeerConnection; private ch: RTCDataChannel | null = null;
  private re = new Reassembler();
  private waiting = new Map<string, { ok: (r: HubReply) => void; no: (e: Error) => void; t: ReturnType<typeof setTimeout> }>();
  private openWaiters: { ok: () => void; no: (e: Error) => void }[] = [];

  private constructor() {
    this.pc = new RTCPeerConnection(CFG);
    this.pc.onconnectionstatechange = () => { if (["failed", "closed", "disconnected"].includes(this.pc.connectionState)) this.setState("closed"); };
  }
  private setState(s: LinkState) {
    if (this.state === s) return;
    this.state = s; this.onState?.(s);
    if (s === "open") this.openWaiters.splice(0).forEach((w) => w.ok());
    if (s === "closed") { this.openWaiters.splice(0).forEach((w) => w.no(new Error("link closed"))); for (const [id, w] of this.waiting) { clearTimeout(w.t); w.no(new Error("link closed")); this.waiting.delete(id); } }
  }
  private wire(ch: RTCDataChannel) {
    this.ch = ch;
    ch.onopen = () => this.setState("open");
    ch.onclose = () => this.setState("closed");
    ch.onmessage = (m) => {
      let frame; try { frame = JSON.parse(String(m.data)); } catch { return; }
      const text = this.re.push(frame); if (text === null) return;
      let w: Wire; try { w = JSON.parse(text); } catch { return; }
      if (w.k === "poke") this.onPoke?.();
      else if (w.k === "res") { const p = this.waiting.get(w.id); if (p) { clearTimeout(p.t); this.waiting.delete(w.id); p.ok(w.body); } }
      else if (w.k === "req" && this.onRequest) {
        void this.onRequest(w.body).then((r) => this.send({ k: "res", id: w.id, body: r }), () => this.send({ k: "res", id: w.id, body: { status: 500, body: { error: "hub_failed" } } }));
      }
    };
  }
  private send(w: Wire) {
    if (!this.ch || this.ch.readyState !== "open") throw new Error("link closed");
    for (const f of toFrames(rid(), JSON.stringify(w))) this.ch.send(JSON.stringify(f));
  }
  poke() { try { this.send({ k: "poke" }); } catch { /* peer gone */ } }
  request(body: HubRequest, timeoutMs = 20_000): Promise<HubReply> {
    return new Promise((ok, no) => {
      if (this.state !== "open") return no(new Error("link closed"));
      const id = rid();
      const t = setTimeout(() => { this.waiting.delete(id); no(new Error("timeout")); }, timeoutMs);
      this.waiting.set(id, { ok, no, t });
      try { this.send({ k: "req", id, body }); } catch (e) { clearTimeout(t); this.waiting.delete(id); no(e as Error); }
    });
  }
  whenOpen(timeoutMs = 60_000): Promise<void> {
    if (this.state === "open") return Promise.resolve();
    return new Promise((ok, no) => { const t = setTimeout(() => no(new Error("timeout")), timeoutMs); this.openWaiters.push({ ok: () => { clearTimeout(t); ok(); }, no: (e) => { clearTimeout(t); no(e); } }); });
  }
  close() { try { this.ch?.close(); this.pc.close(); } catch { /* already closed */ } this.setState("closed"); }

  private async gathered(): Promise<string> {
    if (this.pc.iceGatheringState !== "complete") {
      await new Promise<void>((ok) => {
        const done = () => { if (this.pc.iceGatheringState === "complete") { this.pc.removeEventListener("icegatheringstatechange", done); ok(); } };
        this.pc.addEventListener("icegatheringstatechange", done); setTimeout(ok, 4000);
      });
    }
    return this.pc.localDescription!.sdp;
  }

  /** The phone that shows its code first (the owner's phone). */
  static async host(extra: { invite?: string; shop?: string; shopName?: string } = {}) {
    const link = new PeerLink();
    link.wire(link.pc.createDataChannel("tarazu", { ordered: true }));
    await link.pc.setLocalDescription(await link.pc.createOffer());
    const sdp = await link.gathered();
    const offer = encodeSignal({ t: "offer", sdp, ...extra });
    return { link, offer, accept: async (answerCode: string) => { const a = decodeSignal(answerCode); if (a.t !== "answer") throw new Error("this is not an answer code"); await link.pc.setRemoteDescription({ type: "answer", sdp: a.sdp }); } };
  }
  /** The phone that scans it (the helper's phone). */
  static async guest(offerCode: string) {
    const o = decodeSignal(offerCode);
    if (o.t !== "offer") throw new Error("this is not an offer code");
    const link = new PeerLink();
    link.pc.ondatachannel = (e) => link.wire(e.channel);
    await link.pc.setRemoteDescription({ type: "offer", sdp: o.sdp });
    await link.pc.setLocalDescription(await link.pc.createAnswer());
    const sdp = await link.gathered();
    return { link, answer: encodeSignal({ t: "answer", sdp }), offer: o as Signal };
  }
}
export const p2pSupported = () => typeof RTCPeerConnection !== "undefined";
