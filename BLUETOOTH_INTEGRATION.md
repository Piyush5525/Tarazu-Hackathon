# Bluetooth and nearby communication (Phase 1.5)

## Status in one line
The **session protocol** (authenticated, encrypted, incremental, resumable) is built and **verified over real TCP sockets on a PC**. The **Android native module is written but has never been compiled or run**: no Android SDK exists on the development PC and no phone was available. Do not claim Bluetooth/Nearby sync works until `DEVICE_TESTING_GUIDE.md` has been run on two phones.

| Layer | File | Status |
|---|---|---|
| Entry rules (origin signature, role, permissions, order, placeholders) | `shared/core/sync/nearby.ts` | verified (unit + session tests) |
| Authenticated encrypted session over any byte link, batches, acks, resume, retry | `shared/core/sync/session.ts` | **verified over real loopback TCP**: full exchange, drop mid-transfer then resume, stranger/removed phone/other shop/imposter refused, nothing readable on the wire, tampered frame ends the session, view rules, relay hand-off |
| Route choice (cloud / direct / relay via the other phone) | `shared/core/sync/route.ts` | verified (pure function) |
| JS bridge: plugin interface, `linkFromPlugin`, `nearbySync`, `shopTagOf` | `shared/sdk/nearby-bridge.ts` | verified against a **fake plugin** (simulated hardware) |
| Android plugin (Google Nearby Connections, Capacitor) | `native/android/tarazu-nearby/` | **UNBUILT, UNTESTED on hardware** |
| Test page for two phones | `native/harness/`, `e2e/harness.mjs` | page verified in two desktop browsers against the real server (no radio) |

## Evaluation of the options (reasoning, not measurement)

| Option | Decision | Why |
|---|---|---|
| **Google Nearby Connections** | **chosen** | discovery + advertising + encrypted-capable byte payloads between two Android phones over BLE/Bluetooth/Wi-Fi, works with no internet, automatic medium upgrade. Costs: needs Google Play services (so not on phones without them), Android only, a native module |
| Wi-Fi Direct / hotspot + local socket | fallback worth building if Nearby proves unreliable | the same `Link` contract fits a TCP socket (that is exactly what the verified tests use), but a web page cannot listen on a socket, so it also needs native code, and Android's Wi-Fi Direct group setup is fiddly |
| BLE GATT | rejected for data | slow, small MTU; fine only for discovery |
| Bluetooth Classic RFCOMM | possible alternative | simple stream, Android only; Nearby already uses it underneath |
| Web Bluetooth | **not possible** | a page cannot be a peripheral or accept connections |
| WebRTC (existing owner-phone hub link) | already working on one network | `docs/no-computer-mode.md`; needs signalling by QR, same network |

## Contract between radio and engine
Native gives bytes, the engine does everything else. Nothing in the Kotlin layer is trusted with anything.

```ts
interface Link { send(b: Uint8Array): void; onData(cb): void; onClose(cb): void; close(): void }
const result = await runSession({ core, shopId, identity, directory, link, initiator, batch?, policyOf?, serverKey? })
// result: { complete, peerDeviceId, peerRole, sentEvents, receivedNew, rejected[], deferred, bytesOut, bytesIn, relayHeld[], error? }
```

What a session guarantees (all tested):
1. **Mutual authentication.** Each side sends a signed ephemeral key; the other checks it against the shop directory. A stranger, a removed phone, a phone of another shop, or a phone using someone else's id is refused before any data moves.
2. **Encryption and anti-replay.** X25519 + HKDF session key, XChaCha20-Poly1305 per frame, counter checked in order. The radio sees only ciphertext.
3. **Incremental.** Each side sends a summary of what it already holds per origin phone and receives only the missing entries, in batches (default 50), each batch acknowledged. After a dropped link the next session recomputes the summary from the stored log, so it resumes from exactly what arrived. A second meeting with nothing new moves nothing.
4. **No duplicates, no replays of money.** Entries are keyed by event id; accepted strictly in per-origin sequence; anything already held is skipped.
5. **View rules.** Entries the other person may not see (customers, balances, stock switched off by the owner) travel as content-free placeholders so their sequence has no gap; cost data is stripped (or sealed to the server for onward relay).
6. **Relay.** Entries received from the other phone are returned in `relayHeld` unchanged and still signed by their author; when this phone has internet it uploads them with `api.relayPush` (`hops` limited to 1), the server verifies the **author's** signature, and the server's acknowledgements and relayed pull pages carry proofs the relay cannot forge (`verifyAcks`, `acceptRelayedPage`).
7. **Retry.** `syncWithRetry(connect, make)` retries with backoff; each attempt resumes.
8. **Choosing the route.** `chooseRoute({cloud, peerNearby, iHaveInternet, peerHasInternet})` returns which of cloud / peer / relay-via-peer to use; switching is just calling the other transport, since all use the same signed events.

## The Android plugin (`TarazuNearby`)
Methods: `requestNearbyPermissions`, `start({deviceId, shopTag})` (advertise + discover together, strategy P2P_CLUSTER), `stop`, `send({endpointId, data(base64)})`, `disconnect`. Events: `peerFound`, `peerLost`, `connectionInitiated`, `connected`, `connectFailed`, `disconnected`, `data`.
* The advertised name is `shopTag|deviceId`: a 6-byte hash of the shop id and a random device id, no names or amounts. Phones of other shops are ignored before connecting; the lower device id requests the connection so two phones never request each other.
* Nearby bytes payloads are limited to about 32 KB: the plugin splits into 30 KB chunks with an index and delivers them in order. The session layer frames its own bytes on top.
* The authentication digits Nearby offers are surfaced (`connectionInitiated.authToken`) for first-time pairing UIs, but routine authentication is the signature handshake above, so a stranger who connects at the radio level learns nothing and receives nothing.
* Written against Capacitor 6+ and `play-services-nearby` 19.x from memory of the APIs plus the Nearby documentation; **it may not compile as written**. Permissions are in its manifest.

## Not verified
Range, throughput over a real radio, battery, Android background limits (foreground service needed to keep syncing with the screen off), interference, behaviour with 2+ helpers at once, phones without Google Play services, Android < 8.
