package app.tarazu.nearby

// UNBUILT / UNTESTED ON HARDWARE. Written against Capacitor 6+ and play-services-nearby 19.x; needs an Android SDK to compile and two phones to verify.
// Non-visual byte pipe only: it advertises, discovers, connects to ONE authorised peer at a time and moves opaque bytes. All authentication,
// encryption, signatures, permissions and sync rules live in the TypeScript session (shared/core/sync/session.ts); this layer is trusted with nothing.
import android.Manifest
import android.os.Build
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.AdvertisingOptions
import com.google.android.gms.nearby.connection.ConnectionInfo
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback
import com.google.android.gms.nearby.connection.ConnectionResolution
import com.google.android.gms.nearby.connection.ConnectionsClient
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo
import com.google.android.gms.nearby.connection.DiscoveryOptions
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback
import com.google.android.gms.nearby.connection.Payload
import com.google.android.gms.nearby.connection.PayloadCallback
import com.google.android.gms.nearby.connection.PayloadTransferUpdate
import com.google.android.gms.nearby.connection.Strategy
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap

@CapacitorPlugin(
    name = "TarazuNearby",
    permissions = [
        Permission(alias = "nearby", strings = [
            Manifest.permission.ACCESS_FINE_LOCATION,          // Android 11 and below (BLE scan)
            Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT, // Android 12+
            Manifest.permission.NEARBY_WIFI_DEVICES             // Android 13+
        ])
    ]
)
class TarazuNearbyPlugin : Plugin() {
    private val serviceId = "app.tarazu.shop.v1"
    private lateinit var client: ConnectionsClient
    private var shopTag = ""            // short, non-secret hash of the shop id: lets a phone ignore strangers' advertisements before connecting
    private var deviceId = ""
    private val connected = ConcurrentHashMap<String, Boolean>()
    private val maxChunk = 30_000        // Nearby bytes payloads are limited to ~32 KB: we split and reassemble
    private val outCounter = ConcurrentHashMap<String, Int>()
    private val inBuf = ConcurrentHashMap<String, java.util.TreeMap<Int, ByteArray>>()
    private val inNext = ConcurrentHashMap<String, Int>()

    override fun load() { client = Nearby.getConnectionsClient(context) }

    /** The permissions the current Android version needs. Call first; resolves {granted:boolean}. */
    @PluginMethod
    fun requestNearbyPermissions(call: PluginCall) {
        if (getPermissionState("nearby").toString() == "granted") { call.resolve(JSObject().put("granted", true)); return }
        requestPermissionForAlias("nearby", call, "permCallback")
    }
    @PermissionCallback
    private fun permCallback(call: PluginCall) { call.resolve(JSObject().put("granted", getPermissionState("nearby").toString() == "granted")) }

    /** Advertise and discover at once so either phone can start. Args: {deviceId, shopTag, displayName}. */
    @PluginMethod
    fun start(call: PluginCall) {
        deviceId = call.getString("deviceId") ?: return call.reject("deviceId required")
        shopTag = call.getString("shopTag") ?: return call.reject("shopTag required")
        val name = "$shopTag|$deviceId"           // endpoint name: no names, no amounts, nothing private
        val adv = AdvertisingOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build()
        val dis = DiscoveryOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build()
        client.startAdvertising(name, serviceId, lifecycle, adv)
            .addOnSuccessListener {
                client.startDiscovery(serviceId, discovery, dis)
                    .addOnSuccessListener { call.resolve() }
                    .addOnFailureListener { call.reject("discovery failed: ${it.message}") }
            }
            .addOnFailureListener { call.reject("advertising failed: ${it.message}") }
    }

    @PluginMethod
    fun stop(call: PluginCall) { client.stopAdvertising(); client.stopDiscovery(); client.stopAllEndpoints(); connected.clear(); call.resolve() }

    /** Send opaque bytes (base64) to a connected endpoint; split into <=30 KB chunks with an index so the other side can reassemble in order. */
    @PluginMethod
    fun send(call: PluginCall) {
        val ep = call.getString("endpointId") ?: return call.reject("endpointId required")
        val bytes = Base64.decode(call.getString("data") ?: return call.reject("data required"), Base64.NO_WRAP)
        var off = 0
        do {
            val n = minOf(maxChunk, bytes.size - off)
            val idx = outCounter.merge(ep, 1) { a, b -> a + b }!! - 1
            val buf = ByteBuffer.allocate(5 + n).putInt(idx).put(if (off + n >= bytes.size) 1 else 0).put(bytes, off, n).array()
            client.sendPayload(ep, Payload.fromBytes(buf))
            off += n
        } while (off < bytes.size)
        call.resolve()
    }

    @PluginMethod
    fun disconnect(call: PluginCall) { call.getString("endpointId")?.let { client.disconnectFromEndpoint(it); cleanup(it) }; call.resolve() }

    private fun cleanup(ep: String) { connected.remove(ep); outCounter.remove(ep); inBuf.remove(ep); inNext.remove(ep) }

    private val discovery = object : EndpointDiscoveryCallback() {
        override fun onEndpointFound(ep: String, info: DiscoveredEndpointInfo) {
            val parts = info.endpointName.split("|")
            if (parts.size != 2 || parts[0] != shopTag || parts[1] == deviceId) return     // not our shop (or ourselves): ignore, never connect
            notifyListeners("peerFound", JSObject().put("endpointId", ep).put("deviceId", parts[1]))
            // the lower deviceId requests, so two phones never request each other at once
            if (deviceId < parts[1]) client.requestConnection("$shopTag|$deviceId", ep, lifecycle)
        }
        override fun onEndpointLost(ep: String) { notifyListeners("peerLost", JSObject().put("endpointId", ep)) }
    }

    private val lifecycle = object : ConnectionLifecycleCallback() {
        override fun onConnectionInitiated(ep: String, info: ConnectionInfo) {
            // The six-digit authentication token is shown to / compared by the app only for first pairing; routine sync is authenticated by signatures in the session layer.
            val parts = info.endpointName.split("|")
            if (parts.size != 2 || parts[0] != shopTag) { client.rejectConnection(ep); return }
            notifyListeners("connectionInitiated", JSObject().put("endpointId", ep).put("deviceId", parts[1]).put("authToken", info.authenticationDigits))
            client.acceptConnection(ep, payloads)
        }
        override fun onConnectionResult(ep: String, result: ConnectionResolution) {
            if (result.status.statusCode == ConnectionsStatusCodes.STATUS_OK) { connected[ep] = true; notifyListeners("connected", JSObject().put("endpointId", ep)) }
            else notifyListeners("connectFailed", JSObject().put("endpointId", ep).put("code", result.status.statusCode))
        }
        override fun onDisconnected(ep: String) { cleanup(ep); notifyListeners("disconnected", JSObject().put("endpointId", ep)) }
    }

    private val payloads = object : PayloadCallback() {
        override fun onPayloadReceived(ep: String, p: Payload) {
            val b = p.asBytes() ?: return
            if (b.size < 5) return
            val bb = ByteBuffer.wrap(b); val idx = bb.int; val last = bb.get().toInt() == 1
            val body = ByteArray(b.size - 5); bb.get(body)
            val buf = inBuf.getOrPut(ep) { java.util.TreeMap() }; buf[idx] = body
            var next = inNext[ep] ?: 0
            while (buf.containsKey(next)) { // deliver strictly in order, even if the radio reordered chunks
                val chunk = buf.remove(next)!!; next++
                notifyListeners("data", JSObject().put("endpointId", ep).put("data", Base64.encodeToString(chunk, Base64.NO_WRAP)))
            }
            inNext[ep] = next; if (last) { /* message boundaries are not needed: the session layer frames its own bytes */ }
        }
        override fun onPayloadTransferUpdate(ep: String, u: PayloadTransferUpdate) {}
    }
}
