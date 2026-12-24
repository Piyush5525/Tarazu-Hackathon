"use client";
// One place for the sync words when the shop uses the internet connection, so the phone's chip and both desktop side bars say the same.
// null = the internet connection is off (or the older words fit): the screens keep the words they always had.
import { useT } from "@/lib/i18n";
import { useShop } from "@/core/ledger/client";

export type SyncWord = { kind: "ok" | "wait" | "offline" | "busy" | "look"; text: string };
export function useSyncWord(): SyncWord | null {
  const t = useT(), s = useShop((x) => x.sync), r = useShop((x) => x.remote), mode = useShop((x) => x.creds?.mode), away = useShop((x) => !!x.movedAway), held = useShop((x) => x.held.count), alarm = useShop((x) => !!x.backup?.on && !!x.backup.problem);
  if (away) return { kind: "look", text: t({ en: "The shop is on another phone now", hi: "दुकान अब दूसरे फ़ोन पर है", bn: "দোকান এখন অন্য ফোনে" }) };
  if (held) return { kind: "look", text: t({ en: "Entries from the old phone. Look", hi: "पुराने फ़ोन की एंट्री। देखो", bn: "পুরনো ফোনের এন্ট্রি। দেখো" }) };
  if (alarm) return { kind: "look", text: t({ en: "Backup needs attention", hi: "बैकअप पर ध्यान दो", bn: "ব্যাকআপে নজর দাও" }) };
  if (!r || r.status === "off" || s.state === "revoked") return null;
  const n = s.pending;
  if (r.joins.length) return { kind: "look", text: t({ en: "A phone wants to join. See it", hi: "एक फ़ोन जुड़ना चाहता है। देखो", bn: "একটি ফোন যোগ দিতে চায়। দেখো" }) };
  if (mode === "hub") {
    if (r.toSend > 0) return r.reachable === false || !s.online ? { kind: "offline", text: t({ en: "Saved on this phone · waiting for internet", hi: "फ़ोन में सेव · इंटरनेट का इंतज़ार", bn: "ফোনে সেভ · ইন্টারনেটের অপেক্ষা" }) } : { kind: "busy", text: t({ en: "Syncing changes…", hi: "बदलाव भेज रहे हैं…", bn: "বদল পাঠানো হচ্ছে…" }) };
    return null;
  }
  if (n > 0 && s.atRelay >= n) return { kind: "wait", text: t({ en: `Sent · waiting for the owner's phone (${n})`, hi: `भेज दिया · मालिक के फ़ोन का इंतज़ार (${n})`, bn: `পাঠানো হয়েছে · মালিকের ফোনের অপেক্ষা (${n})` }) };
  if (n > 0) return !s.online || s.serverReachable === false
    ? { kind: "offline", text: t({ en: `Saved on this phone · waiting for internet (${n})`, hi: `फ़ोन में सेव · इंटरनेट का इंतज़ार (${n})`, bn: `ফোনে সেভ · ইন্টারনেটের অপেক্ষা (${n})` }) }
    : { kind: "busy", text: t({ en: `Saved on this phone · sending (${n})`, hi: `फ़ोन में सेव · भेज रहे हैं (${n})`, bn: `ফোনে সেভ · পাঠানো হচ্ছে (${n})` }) };
  if (s.rejected > 0) return { kind: "look", text: t({ en: `${s.rejected} entries need a look`, hi: `${s.rejected} एंट्री देखनी हैं`, bn: `${s.rejected}টি এন্ট্রি দেখুন` }) };
  if (!s.online || s.serverReachable === false) return { kind: "offline", text: t({ en: "No internet · all saved here", hi: "इंटरनेट नहीं · सब यहाँ सेव है", bn: "ইন্টারনেট নেই · সব এখানে সেভ" }) };
  return s.lastOkAt ? { kind: "ok", text: t({ en: "All saved and synced", hi: "सब सेव और सिंक है", bn: "সব সেভ ও সিঙ্ক" }) } : null;
}
