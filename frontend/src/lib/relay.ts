// The project's own test relay (cloud/relay, Cloudflare free plan). It is only an address: nothing is sent to it until an owner switches the
// internet connection on in Phones & backup. A shop can use another relay by typing its address there.
export const DEFAULT_RELAY = process.env.NEXT_PUBLIC_RELAY_URL || "https://tarazu-sync-relay.tarazu-sync-relay.workers.dev";
