"use client";
// Owner only: switch "add and change customers" on or off for each helper. Uses the existing permission rule (ability "edit_customer",
// on by default) and the existing API; every other switched-off ability of that helper is kept as it is. The shop computer (or the
// owner's phone in no-computer mode) refuses anyone but the owner and enforces the list on every entry it receives.
import { useEffect, useState } from "react";
import { UserCheck, UserX } from "lucide-react";
import { useT } from "@/lib/i18n";
import { listMembers, setMemberPermissions, useShop, type MemberRow } from "@/core/ledger/client";
import { ReadBack } from "@/components/retail/primitives";

const ABILITY = "edit_customer";

export default function HelperPermissions() {
  const t = useT(), sync = useShop((s) => s.sync);
  const [rows, setRows] = useState<MemberRow[] | null>(null), [loadErr, setLoadErr] = useState(false);
  const [ask, setAsk] = useState<{ m: MemberRow; on: boolean } | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [done, setDone] = useState<string | null>(null);
  const load = () => listMembers().then((m) => { setRows(m.filter((x) => x.role === "helper" && !x.revoked)); setLoadErr(false); }).catch(() => setLoadErr(true));
  useEffect(() => { void load(); }, [sync.lastOkAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const on = (m: MemberRow) => !m.denied.includes(ABILITY);
  const save = async () => {
    if (!ask) return;
    const denied = ask.on ? ask.m.denied.filter((d) => d !== ABILITY) : [...new Set([...ask.m.denied, ABILITY])];
    setBusy(true); setErr(null);
    try {
      await setMemberPermissions(ask.m.id, denied, ask.m.granted);
      setDone(ask.on
        ? t({ en: `Saved. ${ask.m.name} can add and change customers again. ${ask.m.name}'s phone learns this at its next sync.`, hi: `सेव हो गया। ${ask.m.name} फिर से ग्राहक जोड़ और बदल सकता है। उसके फ़ोन को अगली सिंक पर पता चलेगा।`, bn: `সেভ হয়েছে। ${ask.m.name} আবার গ্রাহক যোগ ও বদল করতে পারবে। ওর ফোন পরের সিঙ্কে জানবে।` })
        : t({ en: `Saved. ${ask.m.name} can no longer add or change customers. The shop computer refuses it from now on; ${ask.m.name}'s phone learns at its next sync.`, hi: `सेव हो गया। ${ask.m.name} अब ग्राहक नहीं जोड़ या बदल सकता। दुकान का कंप्यूटर अब से मना करेगा; उसके फ़ोन को अगली सिंक पर पता चलेगा।`, bn: `সেভ হয়েছে। ${ask.m.name} আর গ্রাহক যোগ বা বদল করতে পারবে না। দোকানের কম্পিউটার এখন থেকে মানা করবে; ওর ফোন পরের সিঙ্কে জানবে।` }));
      setAsk(null); await load();
    } catch {
      setErr(t({ en: "Unable to save changes. The shop computer could not be reached. Nothing was changed.", hi: "बदलाव सेव नहीं हो पाए। दुकान का कंप्यूटर नहीं मिला। कुछ नहीं बदला।", bn: "বদল সেভ করা গেল না। দোকানের কম্পিউটার পাওয়া যায়নি। কিছুই বদলায়নি।" }));
    }
    setBusy(false);
  };

  return (
    <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4" aria-labelledby="perm-h">
      <h2 id="perm-h" className="text-xl font-semibold">{t({ en: "What helpers may do with customers", hi: "हेल्पर ग्राहकों के साथ क्या कर सकते हैं", bn: "সহকারীরা গ্রাহকদের নিয়ে কী করতে পারে" })}</h2>
      <p className="text-ink-2">{t({ en: "On: the helper can add a customer and change a customer's name, mobile number and address. Off: the helper cannot, but can still sell, give udhaar to existing customers and take payments. Money is never changed by this switch.", hi: "चालू: हेल्पर ग्राहक जोड़ सकता है और ग्राहक का नाम, मोबाइल नंबर और पता बदल सकता है। बंद: नहीं कर सकता; बेचना, पुराने ग्राहकों को उधार देना और पैसा लेना फिर भी कर सकता है। इस बटन से पैसा कभी नहीं बदलता।", bn: "চালু: সহকারী গ্রাহক যোগ করতে আর গ্রাহকের নাম, মোবাইল নম্বর ও ঠিকানা বদলাতে পারে। বন্ধ: পারে না; তবু বিক্রি, পুরনো গ্রাহককে বাকি দেওয়া আর টাকা নেওয়া পারে। এই বোতামে টাকা কখনো বদলায় না।" })}</p>
      {loadErr && <p className="text-ink-3">{t({ en: "This list needs the shop computer.", hi: "इस सूची के लिए दुकान का कंप्यूटर चाहिए।", bn: "এই তালিকার জন্য দোকানের কম্পিউটার লাগবে।" })}</p>}
      {rows && rows.length === 0 && <p className="text-ink-3">{t({ en: "No helpers yet.", hi: "अभी कोई हेल्पर नहीं।", bn: "এখনো কোনো সহকারী নেই।" })}</p>}
      {ask ? (
        <ReadBack
          say={ask.on
            ? t({ en: `${ask.m.name} will be able to add and change customers.`, hi: `${ask.m.name} ग्राहक जोड़ और बदल सकेगा।`, bn: `${ask.m.name} গ্রাহক যোগ ও বদল করতে পারবে।` })
            : t({ en: `${ask.m.name} will not be able to add or change customers. Selling, udhaar and payments stay as they are.`, hi: `${ask.m.name} ग्राहक नहीं जोड़ या बदल सकेगा। बेचना, उधार और पैसा लेना वैसे ही रहेगा।`, bn: `${ask.m.name} গ্রাহক যোগ বা বদল করতে পারবে না। বিক্রি, বাকি আর টাকা নেওয়া যেমন আছে থাকবে।` })}
          busy={busy} error={err} onNo={() => { setAsk(null); setErr(null); }} onYes={save} />
      ) : rows?.map((m) => (
        <button key={m.id} type="button" role="switch" aria-checked={on(m)} data-perm={m.id} onClick={() => { setDone(null); setAsk({ m, on: !on(m) }); }}
          className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left font-bold ${on(m) ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>
          {on(m) ? <UserCheck size={24} className="shrink-0 text-verdigris" /> : <UserX size={24} className="shrink-0 text-terracotta" />}
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{m.name}
            <span className="block text-sm font-normal text-ink-3">{on(m)
              ? t({ en: "On: can add and change customers", hi: "चालू: ग्राहक जोड़ और बदल सकता है", bn: "চালু: গ্রাহক যোগ ও বদল করতে পারে" })
              : t({ en: "Off: cannot add or change customers", hi: "बंद: ग्राहक नहीं जोड़ या बदल सकता", bn: "বন্ধ: গ্রাহক যোগ বা বদল করতে পারে না" })}</span></span>
        </button>
      ))}
      {done && <p role="status" className="rounded-xl bg-verdigris/10 p-3 font-semibold">{done}</p>}
    </section>
  );
}
