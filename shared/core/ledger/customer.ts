// Customer profile editing: one set of rules used by the phone (before saving), the server and the owner-phone hub (schema.ts, before
// storing). A profile edit never touches money: dues, the opening balance and every past entry stay exactly as they are, attached to the
// same customer id. Only the fields listed here can be edited.
import type { Projection } from "./project";
import type { CustomerField, CustomerFieldValues, EventData, Role } from "./types";
import { asciiDigits } from "./money";

export const CUSTOMER_FIELDS: readonly CustomerField[] = ["name", "phone", "altPhone", "address", "note"];
/** longest allowed text per field (the name and note limits are the ones customers were always created with) */
export const FIELD_MAX: Record<CustomerField, number> = { name: 80, phone: 20, altPhone: 20, address: 160, note: 120 };
/** the fields that identify a person: a change to one of these is shown as "before → after" and needs a second Yes */
export const IDENTITY_FIELDS: readonly CustomerField[] = ["name", "phone", "altPhone"];

export type FieldProblem = "name_required" | "too_long" | "bad_characters" | "bad_phone" | "no_letters";
export type EditProblem = "unknown_customer" | "unknown_field" | "invalid" | "nothing_changed" | "permission_denied";

// control characters and the invisible direction overrides that can make a name look like another (not ZWJ / ZWNJ, which Hindi and
// Bengali spelling needs)
const BAD = /[\p{Cc}\u202A-\u202E\u2066-\u2069\u200E\u200F\uFEFF]/u;

/** NFC, every run of spaces / tabs / new lines becomes one space, trimmed. Letters of every script are kept as typed. */
export const cleanText = (raw: string): string => raw.normalize("NFC").replace(/\s+/gu, " ").trim();

export function nameProblem(name: string): FieldProblem | null {
  if (!name) return "name_required";
  if (BAD.test(name)) return "bad_characters";
  if (name.length > FIELD_MAX.name) return "too_long";
  if (!/\p{L}/u.test(name)) return "no_letters";
  return null;
}

export function textProblem(field: "address" | "note", text: string): FieldProblem | null {
  if (BAD.test(text)) return "bad_characters";
  return text.length > FIELD_MAX[field] ? "too_long" : null;
}

const INDIAN_MOBILE = /^[6-9]\d{9}$/;
/**
 * The one stored form of a phone number. Indian mobiles in any usual spelling (+91 98765 43210, 091-98765-43210, 98765-43210, Hindi or
 * Bengali digits) become the 10 digits; another country's number written with "+" stays "+" and its digits; an Indian landline with its
 * STD code (starting 0) keeps its digits. Anything else is refused, never guessed. "" means no number.
 */
export function normalizePhone(raw: string): { ok: true; value: string } | { ok: false } {
  const s = asciiDigits(raw).trim();
  if (!s) return { ok: true, value: "" };
  if (!/^\+?[\d\s().-]+$/.test(s)) return { ok: false };
  const plus = s.startsWith("+"), d = s.replace(/\D/g, "");
  if (plus) {
    if (d.startsWith("91") && d.length === 12) return INDIAN_MOBILE.test(d.slice(2)) ? { ok: true, value: d.slice(2) } : { ok: false };
    return d.length >= 8 && d.length <= 15 && !d.startsWith("0") ? { ok: true, value: "+" + d } : { ok: false };
  }
  if (INDIAN_MOBILE.test(d)) return { ok: true, value: d };
  if (d.length === 12 && d.startsWith("91") && INDIAN_MOBILE.test(d.slice(2))) return { ok: true, value: d.slice(2) };
  if (d.length === 11 && d.startsWith("0") && INDIAN_MOBILE.test(d.slice(1))) return { ok: true, value: d.slice(1) };
  if (d.length === 13 && d.startsWith("091") && INDIAN_MOBILE.test(d.slice(3))) return { ok: true, value: d.slice(3) };
  if (d.startsWith("0") && d.length >= 10 && d.length <= 12 && !d.startsWith("00")) return { ok: true, value: d }; // landline with STD code
  return { ok: false };
}

/** for matching only: the same number however it was written (old customers may hold free text) */
export const phoneKey = (p: string | undefined): string => {
  if (!p) return "";
  const n = normalizePhone(p);
  return n.ok ? n.value : asciiDigits(p).replace(/\D/g, "");
};

/** a value is acceptable to store as it is: the server refuses anything a phone did not clean the same way */
export function storedValueProblem(field: CustomerField, v: string | null): FieldProblem | null {
  if (v === null) return field === "name" ? "name_required" : null;
  if (field === "name") return cleanText(v) !== v ? "bad_characters" : nameProblem(v);
  if (field === "phone" || field === "altPhone") { const n = normalizePhone(v); return n.ok && n.value === v && v !== "" ? null : "bad_phone"; }
  if (cleanText(v) !== v || v === "") return "bad_characters";
  return textProblem(field, v);
}

/** null = every value in this edit may be stored */
export function editSetProblem(set: CustomerFieldValues): string | null {
  const keys = Object.keys(set);
  if (!keys.length) return "an edit must change at least one field";
  for (const k of keys) {
    if (!(CUSTOMER_FIELDS as readonly string[]).includes(k)) return `"${k}" cannot be edited`;
    const p = storedValueProblem(k as CustomerField, set[k as CustomerField] ?? null);
    if (p) return `${k}: ${p}`;
  }
  return null;
}

type Cust = NonNullable<ReturnType<Projection["customers"]["get"]>>;
export const fieldValue = (c: Cust, f: CustomerField): string | null => ((c as Record<string, unknown>)[f] as string | undefined) || null;

export type Duplicates = { samePhone: { customerId: string; name: string }[]; sameName: { customerId: string; name: string }[] };
/** other customers this one could be confused with. A warning only: two real people may share a name, and nothing is ever merged. */
export function possibleDuplicates(book: Projection, exceptId: string | null, v: { name?: string | null; phone?: string | null; altPhone?: string | null }): Duplicates {
  const name = v.name ? cleanText(v.name).toLowerCase() : "", phones = [v.phone, v.altPhone].map((p) => phoneKey(p ?? undefined)).filter(Boolean);
  const out: Duplicates = { samePhone: [], sameName: [] };
  for (const c of book.customers.values()) {
    if (c.customerId === exceptId) continue;
    const theirs = [c.phone, c.altPhone].map((p) => phoneKey(p)).filter(Boolean);
    if (phones.some((p) => theirs.includes(p))) out.samePhone.push({ customerId: c.customerId, name: c.name });
    const names = [c.name, ...(c.aliases ?? [])].map((n) => cleanText(n).toLowerCase());
    if (name && names.includes(name)) out.sameName.push({ customerId: c.customerId, name: c.name });
  }
  return out;
}

export type EditResult =
  | { ok: true; data: Extract<EventData, { k: "CUSTOMER_EDIT" }>; changed: CustomerField[] }
  | { ok: false; problem: EditProblem; fields?: Partial<Record<CustomerField, FieldProblem>> };

/**
 * The domain command behind "Save changes". `input` holds what the form shows, as typed; a field left out is not touched, "" clears an
 * optional field. Only fields whose cleaned value differs from the profile are written, so unchanged information is kept as it is (even an
 * old phone number in a form the rules would no longer accept). `choose` lists fields the owner is settling after two phones disagreed:
 * those are written even when the value is the one already shown, so the disagreement closes.
 */
export function buildCustomerEdit(book: Projection, who: { role: Role; denied?: readonly string[] }, customerId: string, input: Record<string, unknown>, choose: readonly CustomerField[] = []): EditResult {
  if (who.role !== "owner" && (who.denied?.includes("edit_customer") || who.denied?.includes("view_customers"))) return { ok: false, problem: "permission_denied" };
  const c = book.customers.get(customerId);
  if (!c) return { ok: false, problem: "unknown_customer" };
  for (const k of Object.keys(input)) if (!(CUSTOMER_FIELDS as readonly string[]).includes(k)) return { ok: false, problem: "unknown_field" };
  const set: CustomerFieldValues = {}, was: CustomerFieldValues = {}, fields: Partial<Record<CustomerField, FieldProblem>> = {};
  for (const f of CUSTOMER_FIELDS) {
    if (!(f in input)) continue;
    const raw = input[f];
    if (typeof raw !== "string") { fields[f] = "bad_characters"; continue; }
    let v: string;
    if (f === "phone" || f === "altPhone") { const n = normalizePhone(raw); if (!n.ok) { fields[f] = "bad_phone"; continue; } v = n.value; }
    else {
      v = cleanText(raw);
      const p = f === "name" ? nameProblem(v) : v ? textProblem(f, v) : null;
      if (p) { fields[f] = p; continue; }
    }
    const next = v || null, cur = fieldValue(c, f);
    if (next === cur && !choose.includes(f)) continue;
    set[f] = next; was[f] = cur;
  }
  if (Object.keys(fields).length) return { ok: false, problem: "invalid", fields };
  const changed = Object.keys(set) as CustomerField[];
  if (!changed.length) return { ok: false, problem: "nothing_changed" };
  return { ok: true, data: { k: "CUSTOMER_EDIT", ver: 1, customerId, set, was }, changed };
}

/** What the store already holds, for {@link refProblem}. */
export type StoreHas = {
  /** a CUSTOMER_SAVED with this id is stored for THIS shop */
  customer: (customerId: string) => boolean;
  /** a PRODUCT_SAVED with this id is stored for THIS shop */
  product: (productId: string) => boolean;
  /** a CUSTOMER_SAVED with this id is stored for ANOTHER shop on the same server (a shop-computer serving several shops) */
  customerElsewhere?: (customerId: string) => boolean;
};

/**
 * Checked where an entry is stored (shop computer and owner-phone hub), against what that store already holds.
 * - An edit of another shop's customer is refused.
 * - An edit of a customer this store has not received YET is kept. Phones pass entries to each other (nearby sharing, relays), so the edit
 *   can arrive before the customer it belongs to; refusing it would lose a valid change for good. The book shows it as "waiting" and applies
 *   it the moment the customer arrives; it never creates a customer by itself.
 * - A second "new" save of a customer or an item that already exists is refused, so an old balance or an opening stock is never counted twice.
 */
export function refProblem(ev: { data: EventData }, has: StoreHas): string | null {
  const d = ev.data;
  if (d.k === "CUSTOMER_EDIT" && !has.customer(d.customerId) && has.customerElsewhere?.(d.customerId)) return "this customer belongs to another shop";
  if (d.k === "CUSTOMER_SAVED" && d.isNew && has.customer(d.customerId)) return "this customer already exists; a profile change is a CUSTOMER_EDIT";
  if (d.k === "PRODUCT_SAVED" && d.isNew && has.product(d.productId)) return "this item already exists; its opening stock was counted when it was created";
  return null;
}
