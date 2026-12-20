// HTTP contract test for the REST API in docs/openapi.yaml. No browser: starts the real production server (SQLite in a temp dir) and calls every endpoint.
// Run:  npm run build && node e2e/api-contract.mjs
import { PORT, BASE, startServer } from "./lib.mjs";

const server = await startServer();
let failed = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { failed++; console.error("  FAIL:", msg); } else console.log("  ok  ", msg); };
const call = async (method, path, { token, body, headers, raw } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(body !== undefined || raw !== undefined ? { "content-type": "application/json" } : {}), ...headers }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  let j = null; try { j = await r.json(); } catch {}
  return { s: r.status, j, cache: r.headers.get("cache-control") };
};
try {
  let r = await call("GET", "/api/health");
  ok(r.s === 200 && r.j.ok === true && r.j.app === "tarazu", "GET /api/health -> 200 {ok,app}");
  ok(r.cache === "no-store", "responses are cache-control: no-store");

  r = await call("POST", "/api/shop/create", { body: { shopName: "", ownerName: "A", deviceName: "B" } });
  ok(r.s === 400 && r.j.error === "bad_input", "create with empty name -> 400 bad_input");
  r = await call("POST", "/api/shop/create", { raw: "{not json" });
  ok(r.s === 400 && r.j.error === "bad_json", "create with broken JSON -> 400 bad_json");
  r = await call("POST", "/api/shop/create", { body: { shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" } });
  const owner = r.j;
  ok(r.s === 200 && owner.role === "owner" && typeof owner.token === "string" && owner.token.length > 30 && owner.shopId?.startsWith("s_"), "create -> 200 session {shopId,memberId,deviceId,role:owner,token}");

  r = await call("GET", "/api/shop/me");
  ok(r.s === 401 && r.j.error === "no_token", "me without token -> 401 no_token");
  r = await call("GET", "/api/shop/me", { token: "wrong" });
  ok(r.s === 401 && r.j.error === "bad_token", "me with wrong token -> 401 bad_token");
  r = await call("GET", "/api/shop/me", { token: owner.token });
  ok(r.s === 200 && r.j.role === "owner" && r.j.shopName === "Gupta Kirana", "me -> 200 {shopName, role, memberName, deviceName}");
  r = await call("GET", "/api/shop/nothing", { token: owner.token });
  ok(r.s === 404 && r.j.error === "unknown", "unknown GET op -> 404 unknown");
  r = await call("GET", "/api/shop/me", { token: owner.token, headers: { origin: "https://evil.example" } });
  ok(r.s === 403 && r.j.error === "bad_origin", "foreign Origin header -> 403 bad_origin");

  r = await call("POST", "/api/shop/invite", { token: owner.token, body: { role: "helper" } });
  const inv = r.j;
  ok(r.s === 200 && /^[2-9A-Z]{8}$/.test(inv.code) && inv.role === "helper" && inv.expiresAt > Date.now(), "invite -> 200 {code(8 chars), expiresAt, role}");
  r = await call("POST", "/api/shop/join", { body: { code: "ZZZZZZZZ", name: "Raju", deviceName: "Helper phone" } });
  ok(r.s === 404 && r.j.error === "bad_code", "join with unknown code -> 404 bad_code");
  r = await call("POST", "/api/shop/join", { body: { code: inv.code, name: "", deviceName: "Helper phone" } });
  ok(r.s === 400 && r.j.error === "bad_input", "join with empty name -> 400 bad_input");
  r = await call("POST", "/api/shop/join", { body: { code: inv.code.toLowerCase(), name: "Raju", deviceName: "Helper phone" } });
  const helper = r.j;
  ok(r.s === 200 && helper.role === "helper" && helper.shopId === owner.shopId && helper.token !== owner.token, "join (code is case-insensitive) -> 200 session with role helper");
  r = await call("POST", "/api/shop/join", { body: { code: inv.code, name: "Again", deviceName: "Third" } });
  ok(r.s === 410 && r.j.error === "code_used", "join with a used code -> 410 code_used");

  r = await call("POST", "/api/shop/invite", { token: helper.token, body: {} });
  ok(r.s === 403 && r.j.error === "owner_only", "helper cannot invite -> 403 owner_only");
  r = await call("GET", "/api/shop/devices", { token: helper.token });
  ok(r.s === 403 && r.j.error === "owner_only", "helper cannot list devices -> 403 owner_only");
  r = await call("GET", "/api/shop/devices", { token: owner.token });
  ok(r.s === 200 && r.j.devices.length === 2 && r.j.devices.every((d) => typeof d.revoked === "boolean"), "owner lists devices -> 200 {devices[2]}");
  r = await call("GET", "/api/shop/quarantine", { token: owner.token });
  ok(r.s === 200 && Array.isArray(r.j.items), "owner lists quarantine -> 200 {items[]}");

  // ---- sync ----
  r = await call("GET", "/api/sync/pull?after=0", { token: owner.token });
  ok(r.s === 200 && Array.isArray(r.j.events) && r.j.events.length === 0 && r.j.hasMore === false && r.j.serverCursor === 0 && r.j.me.role === "owner", "pull on an empty shop -> 200 {events:[],nextCursor,hasMore:false,serverCursor,deviceLastSeq,me}");
  r = await call("GET", "/api/sync/pull", {});
  ok(r.s === 401, "pull without token -> 401");
  r = await call("POST", "/api/sync/push", { token: owner.token, body: { events: [] } });
  ok(r.s === 200 && Array.isArray(r.j.acks) && r.j.acks.length === 0 && r.j.cursor === 0, "push [] -> 200 {acks:[],cursor}");
  r = await call("POST", "/api/sync/push", { token: owner.token, body: { events: Array.from({ length: 501 }, (_, i) => ({ id: "x" + i })) } });
  ok(r.s === 400 && r.j.error === "bad_batch", "push of 501 events -> 400 bad_batch");
  r = await call("POST", "/api/sync/push", { token: owner.token, body: { events: [{ id: "garbage-event-1", seq: 1 }] } });
  ok(r.s === 200 && r.j.acks[0].status === "rejected" && typeof r.j.acks[0].reason === "string", "push of a malformed event -> 200 ack {status:rejected,reason}");
  r = await call("GET", "/api/shop/quarantine", { token: owner.token });
  ok(r.j.items.length === 1 && /^invalid:/.test(r.j.items[0].reason), "the malformed event was quarantined, not dropped");
  r = await call("POST", "/api/sync/nothing", { token: owner.token, body: {} });
  ok(r.s === 404 && r.j.error === "unknown", "unknown sync op -> 404 unknown");

  // ---- Tara (language understanding; the model is optional) ----
  r = await call("GET", "/api/tara");
  ok(r.s === 200 && typeof r.j.available === "boolean" && "provider" in r.j, "GET /api/tara -> 200 {provider,model,available,reason?} (no auth needed)");
  r = await call("POST", "/api/tara", { body: { text: "teen kilo chawal bech do" } });
  ok(r.s === 401, "POST /api/tara without token -> 401");
  r = await call("POST", "/api/tara", { token: helper.token, body: { text: "  " } });
  ok(r.s === 400 && r.j.error === "empty", "POST /api/tara with empty text -> 400 empty");
  r = await call("POST", "/api/tara", { token: helper.token, body: { text: "teen kilo chawal bech do", mode: "rules" } });
  ok(r.s === 200 && r.j.source === "rules" && r.j.parsed.intent === "sale", "POST /api/tara mode=rules -> 200 {source:'rules',parsed:{intent:'sale',..},confident}");

  // ---- revoke ----
  r = await call("POST", "/api/shop/revoke", { token: owner.token, body: { deviceId: owner.deviceId } });
  ok(r.s === 400 && r.j.error === "cannot_revoke_self", "owner revoking own phone -> 400 cannot_revoke_self");
  r = await call("POST", "/api/shop/revoke", { token: owner.token, body: { deviceId: "d_nope" } });
  ok(r.s === 404 && r.j.error === "no_such_device", "revoke unknown device -> 404 no_such_device");
  r = await call("POST", "/api/shop/revoke", { token: owner.token, body: { deviceId: helper.deviceId } });
  ok(r.s === 200 && r.j.ok === true, "revoke helper phone -> 200 {ok:true}");
  r = await call("GET", "/api/shop/me", { token: helper.token });
  ok(r.s === 403 && r.j.error === "revoked", "a revoked phone is refused -> 403 revoked");
} catch (e) { failed++; console.error("CONTRACT TEST CRASHED:", e); }
finally { server.stop(); }
console.log(failed ? `\nAPI CONTRACT FAILED (${failed} of ${n})` : `\nAPI CONTRACT PASSED (${n} checks)`);
process.exit(failed ? 1 : 0);
