import { describe, expect, it } from "vitest";
import { maskLogin, MAX_LOGIN_TRIES, normLogin, Store } from "@/backend/store";

const err = (fn: () => unknown) => { try { fn(); } catch (e) { return e as { code: string; status: number }; } throw new Error("expected an error"); };
function shop() {
  const s = new Store(":memory:");
  const owner = s.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone", login: "Meena@Mail.com", password: "secret12" });
  s.addHelper(s.auth(owner.token), { name: "Raju", login: "+91 98765 43210", password: "raju-pass" });
  const helper = s.login({ login: "9876543210", password: "raju-pass", deviceName: "Helper phone" });
  return { s, owner, helper };
}

describe("login names", () => {
  it("accepts emails (any case) and Indian mobiles in the usual spellings, nothing else", () => {
    expect(normLogin(" Meena@Mail.com ")).toBe("meena@mail.com");
    expect(normLogin("+91 98765 43210")).toBe("9876543210");
    expect(normLogin("09876543210")).toBe("9876543210");
    expect(normLogin("12345")).toBeNull();
    expect(normLogin("a@b")).toBeNull();
    expect(normLogin("")).toBeNull();
    expect(maskLogin("meena@mail.com")).toBe("me•••@mail.com");
  });
});

describe("password login", () => {
  it("signs a new phone in as that person, by email or by number", () => {
    const { s, owner, helper } = shop();
    const a = s.login({ login: "MEENA@mail.com", password: "secret12", deviceName: "New phone" });
    expect(a.memberId).toBe(owner.memberId); expect(a.role).toBe("owner");
    expect(s.auth(a.token).deviceName).toBe("New phone");
    expect(helper.role).toBe("helper");
  });
  it("a wrong password and an unknown login get the same answer", () => {
    const { s } = shop();
    expect(err(() => s.login({ login: "meena@mail.com", password: "nope!!", deviceName: "x" })).code).toBe("bad_login_or_password");
    expect(err(() => s.login({ login: "ghost@mail.com", password: "secret12", deviceName: "x" })).code).toBe("bad_login_or_password");
  });
  it("locks the account after repeated wrong passwords, even for the right one, then recovers", () => {
    const { s } = shop();
    for (let i = 0; i < MAX_LOGIN_TRIES; i++) err(() => s.login({ login: "meena@mail.com", password: "wrong-pw", deviceName: "x" }));
    expect(err(() => s.login({ login: "meena@mail.com", password: "secret12", deviceName: "x" })).code).toBe("locked");
    s.db.prepare("UPDATE members SET locked_until=? WHERE login='meena@mail.com'").run(Date.now() - 1);
    expect(s.login({ login: "meena@mail.com", password: "secret12", deviceName: "x" }).token).toBeTruthy();
  });
  it("a removed member can not log in, and the password is never stored in clear", () => {
    const { s } = shop();
    s.db.prepare("UPDATE members SET revoked=1 WHERE login='9876543210'").run();
    expect(err(() => s.login({ login: "9876543210", password: "raju-pass", deviceName: "x" })).code).toBe("bad_login_or_password");
    const rows = s.db.prepare("SELECT pass_hash, pass_salt FROM members").all() as { pass_hash: string; pass_salt: string }[];
    expect(JSON.stringify(rows)).not.toContain("secret12");
  });
});

describe("owner adds and resets helpers", () => {
  it("giving an existing helper's login again sets a new password; the old one stops working", () => {
    const { s, owner, helper } = shop();
    const r = s.addHelper(s.auth(owner.token), { name: "Raju", login: "9876543210", password: "fresh-pass" });
    expect((r as { reset?: boolean }).reset).toBe(true);
    expect(err(() => s.login({ login: "9876543210", password: "raju-pass", deviceName: "x" })).code).toBe("bad_login_or_password");
    expect(s.login({ login: "9876543210", password: "fresh-pass", deviceName: "x" }).memberId).toBe(helper.memberId);
  });
  it("a helper cannot add helpers, and a helper needs a valid login and password", () => {
    const { s, owner, helper } = shop();
    expect(err(() => s.addHelper(s.auth(helper.token), { name: "Z", login: "z@mail.com", password: "zzzzzz" })).code).toBe("owner_only");
    expect(err(() => s.addHelper(s.auth(owner.token), { name: "Z", login: "", password: "zzzzzz" })).code).toBe("bad_login");
    expect(err(() => s.addHelper(s.auth(owner.token), { name: "Z", login: "z@mail.com", password: "1" })).code).toBe("weak_password");
  });
});

describe("setting up credentials", () => {
  it("both blank still works; one without the other, a weak password or a taken login is refused", () => {
    const s = new Store(":memory:");
    const o = s.createShop({ shopName: "A", ownerName: "B", deviceName: "C" });
    expect(s.myLogin(s.auth(o.token))).toBeNull();
    expect(err(() => s.createShop({ shopName: "A", ownerName: "B", deviceName: "C", login: "x@y.com" })).code).toBe("weak_password");
    expect(err(() => s.createShop({ shopName: "A", ownerName: "B", deviceName: "C", login: "x@y.com", password: "123" })).code).toBe("weak_password");
    expect(err(() => s.createShop({ shopName: "A", ownerName: "B", deviceName: "C", login: "nope", password: "123456" })).code).toBe("bad_login");
    s.createShop({ shopName: "A", ownerName: "B", deviceName: "C", login: "x@y.com", password: "123456" });
    expect(err(() => s.createShop({ shopName: "A", ownerName: "B", deviceName: "C", login: "X@Y.com", password: "123456" })).code).toBe("login_taken");
  });
  it("a signed-in person can add or change their own login, never someone else's", () => {
    const { s, owner } = shop();
    const plain = new Store(":memory:");
    const p = plain.createShop({ shopName: "A", ownerName: "B", deviceName: "C" });
    plain.setCredentials(plain.auth(p.token), "later@mail.com", "newpass1");
    expect(plain.login({ login: "later@mail.com", password: "newpass1", deviceName: "x" }).memberId).toBe(p.memberId);
    expect(err(() => s.setCredentials(s.auth(owner.token), "9876543210", "secret12")).code).toBe("login_taken");
  });
});

describe("forgot password by email", () => {
  const withSink = () => { const x = shop(); const sent: { email: string; code: string }[] = []; x.s.resetSink = (n) => sent.push({ email: n.email, code: n.code }); return { ...x, sent }; };
  it("an emailed code sets a new password once; the old password stops working", () => {
    const { s, sent } = withSink();
    expect(s.requestReset("MEENA@mail.com").ok).toBe(true);
    expect(sent).toHaveLength(1); expect(sent[0].email).toBe("meena@mail.com");
    expect(s.confirmReset({ login: "meena@mail.com", code: sent[0].code, password: "brand-new1" })).toEqual({ ok: true });
    expect(err(() => s.login({ login: "meena@mail.com", password: "secret12", deviceName: "x" })).code).toBe("bad_login_or_password");
    expect(s.login({ login: "meena@mail.com", password: "brand-new1", deviceName: "x" }).role).toBe("owner");
    expect(err(() => s.confirmReset({ login: "meena@mail.com", code: sent[0].code, password: "again-new1" })).code).toBe("bad_reset");
  });
  it("an unknown email gets the same answer and no email; a phone login can not use it", () => {
    const { s, sent } = withSink();
    expect(s.requestReset("ghost@mail.com").ok).toBe(true); expect(sent).toHaveLength(0);
    expect(err(() => s.requestReset("9876543210")).code).toBe("bad_email");
  });
  it("wrong codes lock the code after 5 tries, a new code is rate-limited, and a weak new password is refused", () => {
    const { s, sent } = withSink();
    s.requestReset("meena@mail.com");
    expect(err(() => s.requestReset("meena@mail.com")).code).toBe("wait_resend");
    expect(err(() => s.confirmReset({ login: "meena@mail.com", code: sent[0].code, password: "1" })).code).toBe("weak_password");
    for (let i = 0; i < 4; i++) expect(err(() => s.confirmReset({ login: "meena@mail.com", code: "000000", password: "brand-new1" })).code).toBe("bad_reset");
    expect(err(() => s.confirmReset({ login: "meena@mail.com", code: "000000", password: "brand-new1" })).code).toBe("reset_locked");
    expect(err(() => s.confirmReset({ login: "meena@mail.com", code: sent[0].code, password: "brand-new1" })).code).toBe("bad_reset");
  });
  it("an expired code is refused, and a reset clears a lockout", () => {
    const { s, sent } = withSink();
    for (let i = 0; i < MAX_LOGIN_TRIES; i++) err(() => s.login({ login: "meena@mail.com", password: "wrong-pw", deviceName: "x" }));
    s.requestReset("meena@mail.com");
    s.db.prepare("UPDATE resets SET expires_at=?").run(Date.now() - 1);
    expect(err(() => s.confirmReset({ login: "meena@mail.com", code: sent[0].code, password: "brand-new1" })).code).toBe("reset_expired");
    s.db.prepare("UPDATE resets SET expires_at=?, created_at=0").run(Date.now() + 60_000);
    s.confirmReset({ login: "meena@mail.com", code: sent[0].code, password: "brand-new1" });
    expect(s.login({ login: "meena@mail.com", password: "brand-new1", deviceName: "x" }).token).toBeTruthy();
  });
});
