// Which way should this phone sync right now? A pure decision so the native bridge, the app and the tests all agree.
export type Reach = { cloud: boolean; peerNearby: boolean; /** this phone is the one with internet among the pair */ iHaveInternet: boolean; peerHasInternet?: boolean };
export type Route = { use: ("cloud" | "peer" | "relay-via-peer")[]; why: string };
export function chooseRoute(r: Reach): Route {
  if (r.cloud && r.peerNearby) return { use: ["cloud", "peer"], why: "internet and a nearby phone: use the cloud, and still swap directly so both match instantly" };
  if (r.cloud) return { use: ["cloud"], why: "internet only" };
  if (r.peerNearby && r.peerHasInternet) return { use: ["peer", "relay-via-peer"], why: "no internet here, but the nearby phone has it: swap entries and let that phone upload for us" };
  if (r.peerNearby) return { use: ["peer"], why: "no internet anywhere: direct swap only; entries wait on each phone until a server is reachable" };
  return { use: [], why: "alone and offline: everything is saved on this phone and will sync later" };
}
