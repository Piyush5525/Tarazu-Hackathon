# Bluetooth and nearby communication

## Status in one line
The **protocol** for nearby sync is built and tested over a simulated link. The **radio** (Bluetooth / Nearby Connections / Wi-Fi Direct) is **not implemented and has never run on hardware**. There is no Android module in this repository.

## Evaluation (written, not measured)
| Option | Fit | Notes |
|---|---|---|
| **Google Nearby Connections** (Android) | best first choice | discovery, pairing prompt, encrypted bytes between two phones over BLE/Bluetooth/Wi-Fi, handles fallback. Needs Google Play services and a native module; not reachable from a web page |
| Wi-Fi Direct / same Wi-Fi or hotspot | good | already working as a direct WebRTC link between browsers (`docs/no-computer-mode.md`); needs the two phones on one network |
| BLE (GATT) | possible | small payloads and slow; only for discovery or tiny sync |
| Bluetooth Classic (RFCOMM) | possible | simple stream; Android only |
| Web Bluetooth | **not suitable** | a page cannot act as a peripheral or accept connections |
| Local socket server on the phone | blocked | a browser cannot listen |
Chosen plan: Android first, Nearby Connections behind a Capacitor plugin, two-phone relay only (no mesh).

## The transport-independent contract (what any radio must give the protocol)
The sync code needs only a pipe that sends and receives bytes between two authenticated phones:
```ts
interface NearbyTransport {
  startDiscovery(): void; stopDiscovery(): void;           // battery: only while the screen is open and the person asked
  onPeerFound(cb: (peer: { id: string; name: string }) => void): void;
  connect(peerId: string): Promise<NearbyLink>;            // person confirms a short code on both phones
}
interface NearbyLink { send(bytes: Uint8Array): Promise<void>; onData(cb: (b: Uint8Array) => void): void; close(): void; onClose(cb: () => void): void; }
```
Everything above that is in `shared/core/sync/nearby.ts`, already tested:
1. Each side sends `makeSummary` (what it has seen per phone).
2. The other answers `envelopesFor(summary)`: only missing entries, oldest first, stripped for the peer's role, owner-only data sealed to the server key.
3. The receiver runs `acceptFromPeer`: checks origin in the directory, not removed, signature, role, switched-off abilities, strict sequence per origin phone. Rejections are returned for the owner's review, never dropped silently; out-of-order entries wait (`deferred`).
4. A phone with internet forwards what it received as a **relay**: `relayBatch` then `POST /api/v1/relay/push`; the server's acknowledgements (with proof) are checked with `verifyAcks` and handed back over the link. Cloud changes for the offline phone come as `relay/pull` pages sealed to it (`acceptRelayedPage`).
5. Only small increments move; the whole database is never re-sent. Duplicates cost nothing (idempotent by event id). One relay hop at most.

## What a native module must still do (pending)
Discovery and advertising with a service id, pairing with a short code confirmed on both screens and bound to the phones' registered keys (so a nearby stranger cannot join), reconnect, foreground-service limits (Android 12+ Bluetooth permissions, background restrictions), chunking above the radio's MTU, and the events listed in FRONTEND_HANDOVER.md.

## Not verified
Range, speed, battery, behaviour under Android background limits, interference, two real phones. Do not state that Bluetooth sync works until `docs/two-phone-checklist.md` has been run on real devices with the plugin.
