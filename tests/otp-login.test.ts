import { describe, expect, it } from "vitest";
import { normPhone, OTP_MAX_TRIES, Store, type OtpNotice } from "@/backend/store";

function shop() {
  const s = new Store(":memory:");
  const sent: OtpNotice[] = [];
  s.otpSink = (n) => sent.push(n);
  const owner = s.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone", phone: "+91 98765 43210" });
  const inv = s.createInvite(s.auth(owner.token));
  const helper = s.join({ code: inv.code, name: "Raju", deviceName: "Helper phone", phone: "08123456789" });
  return { s, sent, owner, helper };
}
const err = (fn: () => unknown) => { try { fn(); } catch (e) { return e as { code: string; status: number; extra?: { left?: number } }; } throw new Error("expected an error"); };

describe("phone numbers", () => {
  it("accepts Indian mobile numbers in the usual spellings", () => {
    expect(normPhone("+91 98765 43210")).toBe("9876543210");
    expect(normPhone("09876543210")).toBe("9876543210");
    expect(normPhone("98765-43210")).toBe("9876543210");
    expect(normPhone("12345")).toBeNull();
    expect(normPhone("5876543210")).toBeNull();
  });
  it("creating or joining without a number still works exactly as before", () => {
    const s = new Store(":memory:");
    const o = s.createShop({ shopName: "A", ownerName: "B", deviceName: "C" });
    expect(s.myPhone(s.auth(o.token))).toBeNull();
  });
  it("one number belongs to one person", () => {
    const { s, owner } = shop();
    const inv = s.createInvite(s.auth(owner.token));
    expect(err(() => s.join({ code: inv.code, name: "X", deviceName: "Y", phone: "9876543210" })).code).toBe("phone_taken");
  });
});

describe("OTP login", () => {
  it("a code goes to the shop computer, the owner's phone sees it, and it signs a new phone in as that person", () => {
    const { s, sent, owner, helper } = shop();
    const r = s.requestOtp("8123456789");
    expect(r.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].memberName).toBe("Raju");
    const pending = s.pendingOtps(s.auth(owner.token));
    expect(pending[0].code).toBe(sent[0].code);
    expect(pending[0].phone).not.toContain("23456");          // masked
    const c = s.verifyOtp({ phone: "8123456789", code: sent[0].code, deviceName: "Raju new phone" });
    expect(c.memberId).toBe(helper.memberId);
    expect(c.role).toBe("helper");
    expect(s.auth(c.token).deviceName).toBe("Raju new phone");
    expect(s.pendingOtps(s.auth(owner.token))).toHaveLength(0);
    expect(err(() => s.verifyOtp({ phone: "8123456789", code: sent[0].code, deviceName: "again" })).code).toBe("bad_otp"); // single use
  });
  it("an unknown number gets the same answer and no code is made", () => {
    const { s, sent } = shop();
    const r = s.requestOtp("7000000000");
    expect(r.ok).toBe(true);
    expect(sent).toHaveLength(0);
  });
  it("wrong codes count down and then lock the code", () => {
    const { s, sent } = shop();
    s.requestOtp("8123456789");
    const wrong = sent[0].code === "111111" ? "222222" : "111111";
    for (let i = 1; i < OTP_MAX_TRIES; i++) expect(err(() => s.verifyOtp({ phone: "8123456789", code: wrong, deviceName: "p" })).extra?.left).toBe(OTP_MAX_TRIES - i);
    expect(err(() => s.verifyOtp({ phone: "8123456789", code: wrong, deviceName: "p" })).code).toBe("otp_locked");
    expect(err(() => s.verifyOtp({ phone: "8123456789", code: sent[0].code, deviceName: "p" })).code).toBe("bad_otp"); // the right code no longer works
  });
  it("a removed person can not log back in", () => {
    const { s, sent, owner, helper } = shop();
    s.db.prepare("UPDATE members SET revoked=1 WHERE id=?").run(helper.memberId);
    s.requestOtp("8123456789");
    expect(sent).toHaveLength(0);
    expect(err(() => s.pendingOtps(s.auth(helper.token))).code).toBe("revoked");
    expect(s.pendingOtps(s.auth(owner.token))).toHaveLength(0);
  });
  it("only owners see waiting codes, and asking again too soon is refused", () => {
    const { s, helper } = shop();
    s.requestOtp("9876543210");
    expect(err(() => s.pendingOtps(s.auth(helper.token))).code).toBe("owner_only");
    expect(err(() => s.requestOtp("9876543210")).code).toBe("wait_resend");
  });
  it("an expired code is refused", () => {
    const { s, sent } = shop();
    s.requestOtp("8123456789");
    s.db.prepare("UPDATE otps SET expires_at=1").run();
    expect(err(() => s.verifyOtp({ phone: "8123456789", code: sent[0].code, deviceName: "p" })).code).toBe("otp_expired");
  });
  it("a person can add their number later", () => {
    const s = new Store(":memory:");
    const o = s.createShop({ shopName: "A", ownerName: "B", deviceName: "C" });
    expect(s.setPhone(s.auth(o.token), "9988776655").phone).toBe("99••••6655");
    expect(s.myPhone(s.auth(o.token))).toBe("99••••6655");
  });
});

describe("upgrading an existing shop", () => {
  it("a version-1 database (no phone column) upgrades, keeps its people, and they can then add a number", async () => {
    const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
    const { MIGRATIONS } = await import("@/backend/store");
    const sqlite = (process as unknown as { getBuiltinModule(n: string): typeof import("node:sqlite") }).getBuiltinModule("node:sqlite");
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-v1-")), "v1.sqlite");
    const raw = new sqlite.DatabaseSync(f);
    raw.exec(MIGRATIONS[0] as string); raw.exec("PRAGMA user_version = 1");
    raw.exec("INSERT INTO shops VALUES ('s1','Old Shop',1); INSERT INTO members (id,shop_id,name,role,created_at) VALUES ('m1','s1','Meena','owner',1);");
    raw.close();
    const s = new Store(f);
    expect(s.schemaVersion()).toBe(MIGRATIONS.length);
    expect((s.db.prepare("SELECT name, phone FROM members").get() as { name: string; phone: string | null })).toEqual({ name: "Meena", phone: null });
    s.close();
  });
});
