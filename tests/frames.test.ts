import { describe, expect, it } from "vitest";
import { decodeSignal, encodeSignal, Reassembler, toFrames } from "@/core/ledger/frames";

const sdp = "v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=ice-ufrag:abcd\r\na=ice-pwd:" + "x".repeat(24) + "\r\na=fingerprint:sha-256 " + Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, "0").toUpperCase()).join(":") + "\r\na=candidate:1 1 udp 2113937151 abcdef12-3456-7890-abcd-ef1234567890.local 54321 typ host\r\na=setup:actpass\r\na=mid:0\r\na=sctp-port:5000\r\n";

describe("connect code", () => {
  it("round-trips, is short enough for a QR, and survives whitespace/line breaks", () => {
    const code = encodeSignal({ t: "offer", sdp, invite: "ABCD2345", shop: "s_1", shopName: "Gupta Kirana" });
    expect(code.startsWith("TZ1.")).toBe(true); expect(code.length).toBeLessThan(900);
    const back = decodeSignal(code.replace(/(.{40})/g, "$1\n  "));
    expect(back).toEqual({ t: "offer", sdp, invite: "ABCD2345", shop: "s_1", shopName: "Gupta Kirana" });
  });
  it("rejects anything that is not a Tarazu code, truncated codes, and oversized input", () => {
    for (const bad of ["", "hello", "TZ1.", "TZ1.@@@@", encodeSignal({ t: "offer", sdp }).slice(0, -8), "TZ1." + "A".repeat(30_000)]) expect(() => decodeSignal(bad)).toThrow();
  });
});
describe("framing", () => {
  const big = JSON.stringify({ events: Array.from({ length: 2000 }, (_, i) => ({ i, pad: "é".repeat(20) })) });
  it("splits and reassembles in any order, with repeats", () => {
    const f = toFrames("m1", big, 5000); expect(f.length).toBeGreaterThan(5);
    const r = new Reassembler(); let out: string | null = null;
    for (const x of [...f].reverse().concat(f[0])) { const y = r.push(JSON.parse(JSON.stringify(x))); if (y) out = y; }
    expect(out).toBe(big);
  });
  it("interleaved messages do not mix; garbage frames are ignored; stale partials expire", () => {
    const a = toFrames("a", "A".repeat(30000), 4000), b = toFrames("b", "B".repeat(30000), 4000), r = new Reassembler(); const got: string[] = [];
    for (let i = 0; i < a.length; i++) for (const f of [a[i], b[i]]) { const y = r.push(f); if (y) got.push(y); }
    expect(got.sort()).toEqual(["A".repeat(30000), "B".repeat(30000)]);
    expect(r.push({ m: "x", i: 9, n: 2, d: "" })).toBeNull(); expect(r.push({ m: "x", i: 0, n: 1e9, d: "" })).toBeNull();
    const c = toFrames("c", "C".repeat(9000), 4000); r.push(c[0], 0); expect(r.push(c[1], 100_000)).toBeNull(); expect(r.push(c[2], 100_001)).toBeNull();
  });
});
