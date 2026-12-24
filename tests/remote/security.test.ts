// Who gets in, who is kept out, what the relay can see, and what a forged, altered or repeated letter can do (nothing).
import "fake-indexeddb/auto"; // before anything that loads Dexie
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as remote from "@/core/sync/remote";
import { getMeta } from "@/core/ledger/db";
import { newIdentity, signText } from "@/core/sync/crypto";
import { invitationText, newId, readInvitation, readLetter, relayUrl, roomOf, writeLetter } from "@/core/sync/letters";
import { HEAD, LIMITS, requestText, type StoredMail } from "@/core/sync/relay-api";
import { cleanup, KEEP } from "../../cloud/relay/src/cleanup";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { sha256 } from "@noble/hashes/sha256";
import { MAGGI, maggi, raju, RAJU, sale } from "./shop";
import { join, ownerPhone, Phone, Relay, URL_ } from "./world";

let relay: Relay, O: Phone;
// a test that runs out of time keeps running into the next one and spoils its shop, so these whole-shop runs get room on a busy computer
vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => { relay = new Relay(); O = await ownerPhone(relay); await O.make(maggi()); await O.make(raju()); });
/** a hand-made request, signed with any key, to any room */
const ask = async (id: { seed: string; pub: string }, room: string, method: string, path: string, body?: unknown, tweak: { time?: number; sig?: string; sent?: string } = {}) => {
  const text = body === undefined ? "" : JSON.stringify(body), time = tweak.time ?? Date.now();
  const r = await relay.fetch(URL_ + path, { method, ...(text ? { body: tweak.sent ?? text } : {}), headers: { [HEAD.key]: id.pub, [HEAD.room]: room, [HEAD.time]: String(time), [HEAD.sig]: tweak.sig ?? signText("relay", requestText(method, path, room, time, bytesToHex(sha256(utf8ToBytes(text)))), id.seed) } });
  return { status: r.status, body: await r.json() as Record<string, unknown> };
};

describe("getting in", () => {
  it("a scanned and a typed invitation both work, both phones show the same number, and nobody is in before the owner's yes", async () => {
    for (const typed of [false, true]) {
      const inv = await remote.invite(O.ctx), h = new Phone("h", relay).bind();
      const { check } = await remote.askToJoin(h.ctx, { code: typed ? inv.text.toLowerCase().replace(/-/g, " ") : inv.qr, name: "Sunil", deviceName: "S phone", url: URL_ });
      expect((await h.sync()).state).toBe("pending"); await O.sync(); const j = (await O.hub()).state.joins!; expect(j).toHaveLength(1); expect(j[0]).toMatchObject({ name: "Sunil", check }); expect(check).toMatch(/^\d{6}$/);
      await h.restart(); expect((await h.sync()).state).toBe("pending"); expect(await getMeta(h.db, "creds")).toBeUndefined(); // still outside, also after a restart
      const id = (await h.cfg())!.id, room = roomOf((await O.cfg())!.id.pub); expect(await ask(id, room, "POST", "/v1/mail", { mails: [writeLetter(room, id, (await O.cfg())!.id.pub, newId(), { t: "push", events: [], have: 0 })] })).toMatchObject({ status: 403, body: { error: "not_approved" } });
      await remote.answerJoin(O.ctx, j[0].pub, true); await O.sync(); expect((await h.sync()).joined?.role).toBe("helper"); await h.sync(); expect(h.book.stock.get(MAGGI)?.value).toBe(100); await h.restart(); expect((await h.sync()).state).toBe("ok");
    }
  });
  it("a typed code survives a connection that drops twice; a wrong code is told at once", async () => {
    let n = 0; relay.onReply = (p, r) => { if (p === "/v1/invites/find" && ++n < 3) throw new TypeError("Failed to fetch"); return r; };
    const H = await join(O, "S", { typed: true }); expect(n).toBe(3); expect(H.book.stock.get(MAGGI)?.value).toBe(100);
    n = 5; const X = new Phone("X", relay).bind(), wrong = (await remote.invite(O.ctx)).text.replace(/^..../, (x) => (x === "AAAA" ? "BBBB" : "AAAA"));
    await expect(remote.askToJoin(X.ctx, { code: wrong, name: "X", deviceName: "x", url: URL_ })).rejects.toMatchObject({ code: "bad_code" }); expect(n).toBe(6);
  });
  it("the owner says no: the phone is told and gets nothing", async () => {
    const inv = await remote.invite(O.ctx), h = new Phone("h", relay).bind(); await remote.askToJoin(h.ctx, { code: inv.qr, name: "X", deviceName: "X" }); await h.sync(); await O.sync();
    await remote.answerJoin(O.ctx, (await h.cfg())!.id.pub, false); await O.sync(); expect(await h.sync()).toMatchObject({ state: "refused", detail: "owner_said_no" }); expect(await h.db.events.count()).toBe(0); expect((await O.hub()).state.devices).toHaveLength(1);
  });
  it("an invitation works once, ends after 15 minutes, and a wrong secret never reaches the owner's screen", async () => {
    const inv = await remote.invite(O.ctx); const a = new Phone("a", relay).bind(), b = new Phone("b", relay).bind();
    for (const p of [a, b]) { await remote.askToJoin(p.ctx, { code: inv.qr, name: p.name, deviceName: p.name }); await p.sync(); }
    await O.sync(); expect((await O.hub()).state.joins).toHaveLength(1); expect(await b.sync()).toMatchObject({ state: "refused", detail: "code_used" });
    const late = await remote.invite(O.ctx), c = new Phone("c", relay).bind(); await remote.askToJoin(c.ctx, { code: late.qr, name: "c", deviceName: "c" }); relay.sql.exec("UPDATE invites SET expires_at = 1"); expect(await c.sync()).toMatchObject({ state: "refused", detail: "code_expired" });
    const good = readInvitation((await remote.invite(O.ctx)).qr), g = new Phone("g", relay).bind(); await remote.askToJoin(g.ctx, { code: invitationText({ lookup: good.lookup, code: "AAAAAAAA", owner: good.owner! }), name: "g", deviceName: "g", url: URL_ }); await g.sync(); await O.sync(); expect(await g.sync()).toMatchObject({ state: "refused", detail: "bad_code" });
    expect((await O.hub()).state.joins).toHaveLength(1);
  });
  it("a relay that points a typed code at another key is caught by the code itself", async () => {
    const inv = await remote.invite(O.ctx), h = new Phone("h", relay).bind(), evil = newIdentity(); relay.onReply = async (p, r) => (p === "/v1/invites/find" ? Response.json({ room: roomOf(evil.pub), owner: evil.pub }) : r);
    await expect(remote.askToJoin(h.ctx, { code: inv.text, name: "h", deviceName: "h", url: URL_ })).rejects.toThrow("bad_code"); expect(await h.cfg()).toBeUndefined();
  });
  it("17: a helper or a stranger cannot open somebody else's room, make invitations, let phones in or make itself the owner", async () => {
    const H = await join(O, "Sunil"), room = roomOf((await O.cfg())!.id.pub), hid = (await H.cfg())!.id, x = newIdentity();
    expect((await ask(x, room, "POST", "/v1/rooms", {})).body.error).toBe("not_your_room"); expect((await ask(hid, room, "POST", "/v1/rooms", {})).body.error).toBe("not_your_room");
    for (const [path, b] of [["/v1/invites", { lookup: "ABCD" }], ["/v1/devices", { pub: x.pub, status: "active" }], ["/v1/rooms/close", {}]] as const) { expect((await ask(hid, room, "POST", path, b)).body.error).toBe("owner_only"); expect((await ask(x, room, "POST", path, b)).body.error).toBe("unknown_phone"); }
    expect((await ask(hid, room, "GET", "/v1/devices")).body.error).toBe("owner_only"); expect((await ask(x, room, "GET", "/v1/mail?after=0")).body.error).toBe("unknown_phone");
    // and if it writes "owner" into its entries, the owner's phone refuses them
    const e = await H.make(sale(1, "cash")); await H.db.events.update((await H.state(e.id))!.n!, { ev: { ...H.core.events.get(e.id)!, actorRole: "owner" } }); await H.sync(); await O.sync(); expect(O.book.stock.get(MAGGI)?.value).toBe(100);
  });
  it("only an encrypted address may be a relay", () => { expect(() => relayUrl("http://relay.example")).toThrow(); expect(() => relayUrl("javascript:alert(1)")).toThrow(); expect(relayUrl("https://relay.example/x?y")).toBe("https://relay.example"); });
});

describe("requests to the relay", () => {
  it("unsigned, wrongly signed, changed or old requests are refused", async () => {
    const id = (await O.cfg())!.id, room = roomOf(id.pub);
    expect((await (await relay.fetch(URL_ + "/v1/mail", { method: "GET" })).json()).error).toBe("not_signed");
    expect((await ask(id, room, "GET", "/v1/mail", undefined, { sig: "0".repeat(128) })).body.error).toBe("bad_signature");
    expect((await ask(id, room, "POST", "/v1/invites", { lookup: "ABCD" }, { sent: '{"lookup":"WXYZ"}' })).body.error).toBe("bad_signature");
    expect((await ask(id, room, "GET", "/v1/mail", undefined, { time: Date.now() - LIMITS.clockMs - 1000 })).body.error).toBe("clock");
  });
  it("sizes and shapes are limited", async () => {
    const id = (await O.cfg())!.id, room = roomOf(id.pub), H = await join(O, "S"), to = (await H.cfg())!.id.pub, m = writeLetter(room, id, to, newId(), { t: "refused", reason: "x" });
    expect((await ask(id, room, "POST", "/v1/mail", { mails: Array(LIMITS.batch + 1).fill(m) })).status).toBe(400); expect((await ask(id, room, "POST", "/v1/mail", { mails: [{ ...m, body: "plain text" }] })).status).toBe(400);
    expect((await ask(id, room, "POST", "/v1/mail", { mails: [{ ...m, body: m.body + "A".repeat(LIMITS.mailBytes) }] })).status).toBe(413); expect((await ask(id, room, "POST", "/v1/mail", { x: "y".repeat(LIMITS.requestBytes) })).status).toBe(413);
    expect((await ask(id, room, "POST", "/v1/mail", { mails: [{ ...m, from: to }] })).status).toBe(400); expect((await ask(id, room, "POST", "/v1/mail/confirm", { ids: ["' OR 1=1 --xxxxxxxx"] })).status).toBe(400);
  });
  it("a used letter id with other content is refused", async () => {
    const id = (await O.cfg())!.id, room = roomOf(id.pub), to = (await (await join(O, "S")).cfg())!.id.pub, one = newId();
    const send = async (r: string) => ((await ask(id, room, "POST", "/v1/mail", { mails: [writeLetter(room, id, to, one, { t: "refused", reason: r })] })).body.receipts as { status: string }[])[0].status; expect(await send("a")).toBe("stored"); expect(await send("b")).toBe("refused");
  });
});

describe("what the relay can see", () => {
  it("no name, item, phone number, amount or secret, in its database, its traffic or its log", async () => {
    const said: string[] = []; for (const k of ["log", "error", "warn"] as const) vi.spyOn(console, k).mockImplementation((...a) => { said.push(a.join(" ")); });
    const inv = await remote.invite(O.ctx), code = readInvitation(inv.qr).code, H = new Phone("Sunil", relay).bind(); await remote.askToJoin(H.ctx, { code: inv.qr, name: "Sunil Kumar", deviceName: "Sunil phone" }); await H.sync(); await O.sync(); await remote.answerJoin(O.ctx, (await H.cfg())!.id.pub, true); await O.sync(); await H.sync(); await H.sync();
    await O.make({ k: "CUSTOMER_SAVED", customerId: "cust-secret", name: "Zubeida Khatun", phone: "9876501234", isNew: true, openingDuePaise: 7654321 }); await H.make(sale(7, "udhaar")); await H.sync(); await O.sync();
    const all = relay.dump() + relay.log.map((l) => l.path + l.body).join("\n") + said.join("\n"); vi.restoreAllMocks();
    const token = (await getMeta<{ token: string; shopId: string }>(H.db, "creds"))!; for (const w of ["Maggi", "Raju", "Sunil", "Zubeida", "9876501234", "7654321", "Fictional Kirana", "SALE", MAGGI, RAJU, "cust-secret", code, token.token, token.shopId, (await H.cfg())!.id.seed, (await O.cfg())!.id.seed]) expect(all.includes(w), w).toBe(false);
    expect(relay.sql.prepare("SELECT * FROM mail").all().length).toBeGreaterThan(3);
  });
  it("a confirmed letter is emptied at once", async () => { const H = await join(O, "S"); await H.make(sale(1, "cash")); await H.sync(); await O.sync(); expect(relay.sql.prepare("SELECT COUNT(*) AS n FROM mail WHERE taken_at IS NOT NULL AND body <> ''").get()).toEqual({ n: 0 }); });
});

describe("forged and repeated letters", () => {
  it("16: an entry or a letter changed on the way never reaches the book", async () => {
    const H = await join(O, "S"); await H.make(sale(3, "cash")); await H.sync(); const n = O.core.events.size; const m = relay.sql.prepare("SELECT seq, body FROM mail WHERE taken_at IS NULL").get() as { seq: number; body: string };
    relay.sql.prepare("UPDATE mail SET body = ? WHERE seq = ?").run(m.body.slice(0, -4) + (m.body.endsWith("AAAA") ? "BBBB" : "AAAA"), m.seq); await O.sync(); expect(O.core.events.size).toBe(n);
    // a proper letter from the helper that carries an entry whose own signature does not fit
    const e = await H.make(sale(1, "cash")), cfg = (await H.cfg())!, real = H.core.events.get(e.id)!; const l = writeLetter(cfg.room, cfg.id, cfg.owner, newId(), { t: "push", have: 0, events: [{ ...real, seq: 1, data: { ...(real.data as object), totalPaise: 1 } as never }] }); await ask(cfg.id, cfg.room, "POST", "/v1/mail", { mails: [l] }); await O.sync(); expect(O.core.events.size).toBe(n);
  });
  it("16: an entry signed by another helper is refused", async () => {
    const A = await join(O, "A"), B = await join(O, "B"), e = await A.make(sale(1, "cash")), b = (await B.cfg())!; const n = O.core.events.size;
    await ask(b.id, b.room, "POST", "/v1/mail", { mails: [writeLetter(b.room, b.id, b.owner, newId(), { t: "push", have: 0, events: [A.core.events.get(e.id)!] })] }); await O.sync(); expect(O.core.events.size).toBe(n); await A.sync(); await O.sync(); await A.sync(); expect(O.core.events.size).toBe(n + 1); expect((await A.counts()).local).toBe(0);
  });
  it("old letters played again change nothing, and old rights do not come back", async () => {
    const H = await join(O, "S"), kept: StoredMail[] = []; relay.onReply = async (p, r) => { if (p === "/v1/mail" && r.status === 200) { const j = await r.clone().json(); if (j.mails) kept.push(...j.mails); } return r; };
    await H.make(sale(4, "cash")); await H.sync(); await O.sync(); await H.sync(); const hub = await O.hub(), mem = hub.state.members[1].id; await O.ctx.lock(async () => (await O.hub()).setPermissions(mem, ["edit_customer"])); await O.sync(); await H.sync(); expect(await getMeta(H.db, "denied")).toEqual(["edit_customer"]);
    const bo = O.core.events.size, bh = H.core.events.size; relay.onReply = async (p, r) => (p === "/v1/mail" && r.status === 200 && (await r.clone().json()).mails ? Response.json({ mails: kept, more: false, next: 0 }) : r);
    for (let i = 0; i < 3; i++) { await O.sync(); await H.sync(); } expect(O.core.events.size).toBe(bo); expect(H.core.events.size).toBe(bh); expect(O.book.stock.get(MAGGI)?.value).toBe(96); expect(H.book.stock.get(MAGGI)?.value).toBe(96); expect(await getMeta(H.db, "denied")).toEqual(["edit_customer"]);
  });
  it("18: two shops on one relay never see each other, and a letter moved to another shop is not readable", async () => {
    const P = await ownerPhone(relay, "Other shop"); await P.make({ ...maggi(5), productId: "prod-other", name: "Other" } as never); const H = await join(O, "S"), G = await join(P, "G"); await O.make(sale(1, "cash")); await P.make({ k: "STOCK_IN", productId: "prod-other", qtyBase: 3 }); for (let i = 0; i < 2; i++) for (const x of [O, P, H, G]) await x.sync();
    expect(H.book.products.has("prod-other")).toBe(false); expect(G.book.products.has(MAGGI)).toBe(false); const h = (await H.cfg())!, g = (await G.cfg())!;
    expect((await ask(g.id, h.room, "GET", "/v1/mail")).body.error).toBe("unknown_phone"); expect(((await ask(g.id, g.room, "POST", "/v1/mail", { mails: [writeLetter(g.room, g.id, h.owner, newId(), { t: "push", events: [], have: 0 })] })).body.receipts as { reason: string }[])[0].reason).toBe("not_allowed");
    const l = writeLetter(h.room, h.id, h.owner, newId(), { t: "push", events: [], have: 0 }), o = (await O.cfg())!.id; expect(readLetter(h.room, o, l)).toBeTruthy(); expect(readLetter(g.room, o, l)).toBeNull(); expect(readLetter(h.room, o, { ...l, from: g.id.pub, sig: signText("mail", "x", g.id.seed) })).toBeNull();
  });
  it("a helper cannot write to another helper", async () => { const A = await join(O, "A"), B = await join(O, "B"), a = (await A.cfg())!, b = (await B.cfg())!; const r = await ask(a.id, a.room, "POST", "/v1/mail", { mails: [writeLetter(a.room, a.id, b.id.pub, newId(), { t: "update", n: 99, acks: [], from: 0, to: 999, events: [], me: { shopName: "x", denied: [] } })] }); expect((r.body.receipts as { reason: string }[])[0].reason).toBe("not_allowed"); });
});

describe("rights and removal", () => {
  it("buying prices are never put into a helper's letters", async () => {
    const H = await join(O, "S"); await O.make({ k: "PRODUCT_SAVED", productId: "prod-oil", name: "Oil", aliases: [], baseUnit: "pc", unitLabel: "bottle", ratePaise: 15000, rateBase: 1, lowStockBase: 1, isNew: true, openingBase: 9, costPaise: 12345 }); await O.make({ k: "STOCK_IN", productId: "prod-oil", qtyBase: 2, costPaise: 24690 }); await O.sync(); await H.sync();
    expect(H.book.products.get("prod-oil")).toMatchObject({ name: "Oil" }); expect(JSON.stringify(await H.db.events.toArray())).not.toMatch(/costPaise|12345|24690/); expect(JSON.stringify(await O.db.events.toArray())).toMatch(/12345/);
  });
  it("rights chosen with the invitation hold from the first minute; rights changed while the helper is offline are applied by the owner's phone", async () => {
    const H = await join(O, "S", { denied: ["edit_customer"] }); expect(await getMeta(H.db, "denied")).toEqual(["edit_customer"]); const mem = (await O.hub()).state.members[1].id;
    H.online = false; const s = await H.make(sale(1, "cash")), ret = await H.make({ k: "STOCK_COUNT", productId: MAGGI, countedBase: 50 }); await O.ctx.lock(async () => (await O.hub()).setPermissions(mem, ["edit_customer", "stock_count"])); H.online = true; await H.sync(); await O.sync(); await H.sync();
    expect((await H.state(s.id))?.delivery).toBe("synced"); expect(await H.state(ret.id)).toMatchObject({ delivery: "rejected", why: expect.stringContaining("stock_count") }); expect(H.core.events.has(ret.id)).toBe(true); // still in the helper's own history
    expect(O.core.events.has(ret.id)).toBe(false); const next = await H.make(sale(2, "cash")); await H.sync(); await O.sync(); await H.sync(); expect((await H.state(next.id))?.delivery).toBe("synced"); expect(O.book.stock.get(MAGGI)?.value).toBe(97);
  });
  it("19: a phone removed while offline: gets nothing more, its waiting entries are not taken, it is told, keeps its history, and can be let back in", async () => {
    const H = await join(O, "S"), pub = (await H.cfg())!.id.pub, id = H.creds.deviceId; H.online = false; const e = await H.make(sale(5, "cash")); await O.make(sale(1, "cash")); await O.sync(); expect(relay.waiting(pub)).toBe(1);
    await O.ctx.lock(async () => (await O.hub()).revoke(id)); await O.make(sale(2, "cash")); await O.sync(); expect(relay.waiting(pub)).toBe(0); // what was waiting for it is gone from the relay
    H.online = true; expect((await H.sync()).state).toBe("revoked"); expect((await H.cfg())!.status).toBe("revoked"); expect(H.core.events.has(e.id)).toBe(true); expect(H.book.stock.get(MAGGI)?.value).toBe(95); await O.sync(); expect(O.book.stock.get(MAGGI)?.value).toBe(97);
    await O.ctx.lock(async () => (await O.hub()).restore(id)); await O.sync(); expect((await H.sync()).state).toBe("ok"); await O.sync(); await H.sync(); expect((await H.state(e.id))?.delivery).toBe("synced"); expect(O.book.stock.get(MAGGI)?.value).toBe(92); expect(H.book.stock.get(MAGGI)?.value).toBe(92);
  });
  it("19: entries that were already at the relay when the phone was removed are not accepted", async () => { const H = await join(O, "S"); await H.make(sale(5, "cash")); await H.sync(); await O.ctx.lock(async () => (await O.hub()).revoke(H.creds.deviceId)); await O.sync(); expect(O.book.stock.get(MAGGI)?.value).toBe(100); });
  it("a letter written before rights were narrowed, and not yet sent, is written again", async () => {
    const H = await join(O, "S"); relay.down = true; O.online = true; await O.make({ k: "PAYMENT", customerId: RAJU, amountPaise: 1111 }); // the owner's phone writes the letter but cannot send it
    relay.down = false; relay.onReply = (p, r) => { if (p === "/v1/mail" && r.status === 200) { /* keep */ } return r; }; relay.onRequest = undefined; const real = relay.fetch; relay.fetch = async (u, i) => { if (u.endsWith("/v1/mail") && i?.method === "POST") throw new TypeError("x"); return real(u, i); }; await O.sync(); expect(await O.db.mailOut.count()).toBe(1);
    await O.ctx.lock(async () => (await O.hub()).setPermissions((await O.hub()).state.members[1].id, ["view_balances"])); relay.fetch = real; await O.sync(); await H.sync(); expect(JSON.stringify(await H.db.events.toArray())).not.toMatch(/1111/);
    await O.ctx.lock(async () => (await O.hub()).setPermissions((await O.hub()).state.members[1].id, [])); await O.sync(); await H.sync(); expect(H.book.due.get(RAJU)?.value).toBe(98_889); // allowed again: what was hidden arrives
  });
  it("a helper that joined over the direct link gets the internet connection without a new invitation; what it had not sent is signed", async () => {
    const hub = await O.hub(), inv = await hub.createInvite(), r = await hub.handle({ op: "join", code: inv.code, name: "Old", deviceName: "Old phone" }), creds = { ...(r.body as object), mode: "peer" } as never, H = new Phone("old", relay).bind(); await H.db.meta.put({ key: "creds", value: creds }); await H.open(creds);
    const token = (creds as { token: string }).token, page = (await hub.handle({ op: "pull", token, after: 0, limit: 300 })).body as { events: { cursor: number; ev: never }[]; nextCursor: number; me: { relay: never } }; for (const x of page.events) await H.db.events.add({ id: (x.ev as { id: string }).id, deviceId: (x.ev as { deviceId: string }).deviceId, seq: (x.ev as { seq: number }).seq, delivery: "synced", cursor: x.cursor, ev: x.ev }); await H.db.meta.put({ key: "cursor", value: page.nextCursor }); await H.load();
    const e = await H.make(sale(3, "cash")); expect((await H.state(e.id))?.ev.sig).toBeUndefined(); const a = await remote.adoptRelay(H.ctx, H.creds.deviceId, page.me.relay); expect(a!.signed).toHaveLength(1);
    expect((await O.ctx.lock(async () => (await O.hub()).handle({ op: "key", token, publicKey: a!.pub }))).status).toBe(200); await remote.keyKnown(H.ctx);
    await O.sync(); await H.sync(); await O.sync(); await H.sync(); expect((await H.state(e.id))?.delivery).toBe("synced"); expect(O.book.stock.get(MAGGI)?.value).toBe(97); await O.make(sale(1, "cash")); await O.sync(); await H.sync(); expect(H.book.stock.get(MAGGI)?.value).toBe(96);
  });
});

describe("keeping and forgetting", () => {
  it("the daily cleanup never touches a letter nobody has confirmed, however old", async () => {
    const H = await join(O, "S"); await H.make(sale(2, "cash")); await H.sync(); const year = Date.now() + 400 * 86_400_000; expect(relay.waiting()).toBe(1); await cleanup(relay.env, year); expect(relay.waiting()).toBe(1); expect(relay.sql.prepare("SELECT COUNT(*) AS n FROM mail WHERE taken_at IS NOT NULL").get()).toEqual({ n: 0 }); expect(relay.sql.prepare("SELECT COUNT(*) AS n FROM invites").get()).toEqual({ n: 0 }); expect(relay.sql.prepare("SELECT COUNT(*) AS n FROM devices").get()).toEqual({ n: 2 });
    await O.sync(); expect(O.book.stock.get(MAGGI)?.value).toBe(98); expect(KEEP.confirmedMs).toBeGreaterThan(remote.TUNE.repeatMs);
  });
  it("switching the internet connection off makes the relay forget the shop; switching it on again brings the helpers back", async () => {
    const H = await join(O, "S"); await remote.turnOff(O.ctx); for (const t of ["rooms", "devices", "invites", "mail"]) expect(relay.sql.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).toEqual({ n: 0 }); expect((await O.sync()).state).toBe("off");
    await H.make(sale(1, "cash")); expect((await H.sync()).state).toBe("busy"); await remote.turnOn(O.ctx, URL_); await O.make(sale(1, "cash")); await O.sync(); for (let i = 0; i < 2; i++) { await H.sync(); await O.sync(); await H.sync(); } expect(O.book.stock.get(MAGGI)?.value).toBe(98); expect(H.book.stock.get(MAGGI)?.value).toBe(98);
  });
});
