"use client";
// The screens' way into the shop commands (batches, returns, UPI checks, shop rules) and the words for every "no" they can answer.
import { useMemo } from "react";
import { getCore, useShop } from "@/core/ledger/client";
import { useBook, useRole } from "@/core/ledger/hooks";
import { projectBatches, type BatchBook, type BatchView } from "@/core/shop/batches";
import { clientSink } from "@/core/shop/client-sink";
import { ShopCommands, type Problem } from "@/core/shop/commands";
import type { BatchDate } from "../../../Tarazu_ML/System_A/A3_Expiry_Risk/src/contract";
import type { LT, useT } from "./i18n";
import type { Lang } from "./store";

export const tzOffsetMin = () => -new Date().getTimezoneOffset();
export const shopDay = (at = Date.now()) => new Date(at + tzOffsetMin() * 60_000).toISOString().slice(0, 10);
export const shopCommands = () => new ShopCommands(clientSink(), null, { tzOffsetMin: tzOffsetMin() });

/** Every batch as this person may see it: a helper never receives a cost. */
export function useBatches(): BatchBook | null {
  const book = useBook(), role = useRole();
  return useMemo(() => (book ? projectBatches(book, { viewer: role, tzOffsetMin: tzOffsetMin() }) : null), [book, role]);
}
/** Batch disagreements waiting for the owner. */
export function useBatchConflicts(): number {
  const rev = useShop((s) => s.rev);
  return useMemo(() => { const b = getCore()?.book; return b ? projectBatches(b, { viewer: "helper", tzOffsetMin: tzOffsetMin() }).conflicts.filter((c) => c.open && c.kind !== "barcode_identity").length : 0; }, [rev]); // eslint-disable-line react-hooks/exhaustive-deps
}

const WHY: Partial<Record<Problem, LT>> = {
  no_lines: { en: "Choose at least one item.", hi: "कम से कम एक सामान चुनो।", bn: "অন্তত একটা জিনিস বেছে নাও।" },
  bad_qty: { en: "This quantity cannot be right. Check the number.", hi: "यह मात्रा सही नहीं है। संख्या देखो।", bn: "এই পরিমাণ ঠিক নয়। সংখ্যাটা দেখো।" },
  unknown_batch: { en: "This batch is not in the book any more. Go back and choose again.", hi: "यह बैच अब बही में नहीं है। वापस जाकर फिर चुनो।", bn: "এই ব্যাচ আর খাতায় নেই। ফিরে গিয়ে আবার বেছে নাও।" },
  batch_not_enough: { en: "There is not that much left in this batch. Choose again.", hi: "इस बैच में इतना नहीं बचा। फिर चुनो।", bn: "এই ব্যাচে এত নেই। আবার বেছে নাও।" },
  batch_not_sellable: { en: "This batch cannot be sold: its date has passed or it is on hold.", hi: "यह बैच नहीं बिक सकता: तारीख़ निकल गई है या रोका हुआ है।", bn: "এই ব্যাচ বিক্রি করা যাবে না: তারিখ পেরিয়েছে বা আটকানো আছে।" },
  allocation_incomplete: { en: "Choose a batch for every packet.", hi: "हर पैकेट के लिए बैच चुनो।", bn: "প্রতিটি প্যাকেটের জন্য ব্যাচ বেছে নাও।" },
  allocation_too_big: { en: "The batches add up to more than the bill.", hi: "बैच का जोड़ बिल से ज़्यादा है।", bn: "ব্যাচের যোগ বিলের চেয়ে বেশি।" },
  batch_belongs_to_other_product: { en: "That batch belongs to another item.", hi: "वह बैच दूसरे सामान का है।", bn: "ওই ব্যাচ অন্য জিনিসের।" },
  invalid_date: { en: "This is not a real date. Look at the pack again.", hi: "यह सही तारीख़ नहीं है। पैकेट फिर देखो।", bn: "এটা আসল তারিখ নয়। প্যাকেট আবার দেখো।" },
  new_batch_needs_choice: { en: "Write the date on the pack, or say the pack has no date.", hi: "पैकेट की तारीख़ लिखो, या बताओ कि तारीख़ नहीं है।", bn: "প্যাকেটের তারিখ লেখো, বা বলো তারিখ নেই।" },
  owner_only: { en: "Only the owner can do this.", hi: "यह सिर्फ़ मालिक कर सकता है।", bn: "এটা শুধু মালিক করতে পারেন।" },
  sale_not_found: { en: "This entry was not found.", hi: "यह एंट्री नहीं मिली।", bn: "এই এন্ট্রি পাওয়া যায়নি।" },
  sale_already_reversed: { en: "This was already cancelled or returned. Nothing was changed.", hi: "यह पहले ही रद्द या वापस हो चुका है। कुछ नहीं बदला।", bn: "এটা আগেই বাতিল বা ফেরত হয়েছে। কিছু বদলায়নি।" },
  return_too_big: { en: "That is more than this bill has. Check how many came back.", hi: "यह बिल से ज़्यादा है। देखो कितना वापस आया।", bn: "এটা বিলের চেয়ে বেশি। কতটা ফেরত এসেছে দেখো।" },
  refund_not_allowed: { en: "Only the owner can give this money back. Please ask the owner.", hi: "ये पैसे सिर्फ़ मालिक वापस दे सकता है। मालिक से कहो।", bn: "এই টাকা শুধু মালিক ফেরত দিতে পারেন। মালিককে বলো।" },
  credit_needs_customer: { en: "Udhaar needs a customer name.", hi: "उधार के लिए ग्राहक का नाम चाहिए।", bn: "বাকির জন্য গ্রাহকের নাম লাগবে।" },
  customer_needed: { en: "Udhaar needs a customer name.", hi: "उधार के लिए ग्राहक का नाम चाहिए।", bn: "বাকির জন্য গ্রাহকের নাম লাগবে।" },
  not_a_upi_payment: { en: "Only a UPI payment can be checked here.", hi: "यहाँ सिर्फ़ UPI पेमेंट जाँच सकते हो।", bn: "এখানে শুধু UPI পেমেন্ট দেখা যায়।" },
  nothing_to_open: { en: "Every item with stock already has a batch.", hi: "माल वाले हर सामान का बैच पहले से है।", bn: "মাল থাকা প্রতিটি জিনিসের ব্যাচ আছে।" },
  bad_amount: { en: "Write an amount above zero.", hi: "शून्य से ज़्यादा रकम लिखो।", bn: "শূন্যের বেশি টাকা লেখো।" },
};
export const problemText = (p: Problem, t: ReturnType<typeof useT>) => t(WHY[p] ?? { en: "This could not be saved. Go back and check the entry.", hi: "यह सेव नहीं हो पाया। वापस जाकर एंट्री देखो।", bn: "এটা সেভ হয়নি। ফিরে গিয়ে এন্ট্রি দেখো।" });

// ---------- dates on packs ----------
const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", bn: "bn-IN" };
/** "12 Jan 2027", "Jan 2027" or "2027": never more exact than what the pack says. */
export function packDate(d: BatchDate | undefined, lang: Lang, nd: (s: string) => string): string | null {
  if (!d?.earliest) return null;
  const x = new Date(d.earliest + "T00:00:00Z"), o: Intl.DateTimeFormatOptions = d.precision === "day" ? { day: "numeric", month: "short", year: "numeric" } : d.precision === "month" ? { month: "short", year: "numeric" } : { year: "numeric" };
  return nd(x.toLocaleDateString(LOCALE[lang], { ...o, timeZone: "UTC", numberingSystem: "latn" }));
}
export const plainDay = (day: string, lang: Lang, nd: (s: string) => string) => nd(new Date(day + "T00:00:00Z").toLocaleDateString(LOCALE[lang], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC", numberingSystem: "latn" }));

const gap = (a: string, b: string) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86_400_000);
export const SOON_DAYS = 30;
export type Freshness = "expired" | "soon" | "fine" | "nodate" | "disputed";
/** Same rule the sale uses: a month-only date is good until the month ends, and is called close from the day the month nears. */
export function freshness(b: BatchView, today: string): { state: Freshness; daysLeft: number | null; date?: BatchDate; best: boolean } {
  const best = !b.expiry && !!b.bestBefore, date = b.expiry ?? b.bestBefore;
  if (date?.verification === "conflict" || date?.verification === "invalid") return { state: "disputed", daysLeft: null, date, best };
  if (!date?.latest) return { state: "nodate", daysLeft: null, best: false };
  const left = gap(date.latest, today);
  return { state: left < 0 ? "expired" : gap(date.earliest ?? date.latest, today) <= SOON_DAYS ? "soon" : "fine", daysLeft: left, date, best };
}
