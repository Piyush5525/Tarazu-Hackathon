// System B2 contract, version "tarazu.b2/1". Everything B2 returns is described here.
// - Offsets are Unicode CODE POINT offsets into the original text, [start, end), so astral characters never shift a span.
// - Numbers are integers: quantities in milli-units (1.5 -> 1500), money in paise. No floats carry a business value.
// - `resolution` says how sure the SYSTEM is, in four honest words. There are no probabilities: nothing here is statistical, so no confidence is invented.
export const B2_VERSION = "tarazu.b2/1" as const;
import type { ValidatedTransaction } from "./transaction";
import type { ReadAsk } from "./ask";

export type Resolution = "exact" | "deterministic" | "ambiguous" | "unresolved";
/** exact: the text equals a local identifier/alias/barcode. deterministic: one rule gave one answer. ambiguous: several answers fit. unresolved: nothing usable. */
export type Span = { start: number; end: number; text: string };
export type Lang = "en" | "hi" | "hing";
/** Three display languages are required; `bn` (Bengali) is optional and present only for the codes that have a reviewed Bengali text. */
export type Text3 = Record<Lang, string> & { bn?: string };

export type NumericProblem =
  | "ambiguous_word" | "bad_grouping" | "too_precise" | "too_large" | "negative_not_allowed" | "inexact_fraction" | "amount_out_of_range" | "unknown_unit" | "dimension_mismatch" | "unit_label_mismatch" | "fraction_not_allowed" | "quantity_out_of_range" | "unit_missing" | "unverified_pack_conversion";

export type NumberEntity = { type: "NUMBER"; span: Span; milli: number; form: "digits" | "words" | "mixed" | "fraction" | "decimal"; resolution: Resolution; problem?: NumericProblem };
export type AmountRole = "unit_price" | "total" | "received" | "outstanding" | "refund" | "discount" | "price_or_total" | "unspecified" | "conflicting";
export type MoneyEntity = { type: "MONEY"; span: Span; paise: number; role: AmountRole; cue?: Span; resolution: Resolution; problem?: NumericProblem };
export type UnitCanon = "g" | "kg" | "quintal" | "ml" | "l" | "piece" | "packet" | "box" | "dozen" | "bottle" | "bag" | "sachet" | "can" | "jar" | "strip";
export type Dimension = "mass" | "volume" | "count";
export type QuantityEntity = { type: "QUANTITY"; span: Span; milli: number; unit: UnitCanon | null; unitRaw?: string; dimension: Dimension | null; resolution: Resolution; problem?: NumericProblem;
  /** B3.4.4: no unit was spoken; the whole number sits right beside a piece-counted product and is read as that many pieces. Shown in the read-back; never used for weights, volumes or fractions. */
  implicitUnit?: "piece" };

export type PaymentMode = "cash" | "upi" | "udhaar";
/** stated: the person named the mode. attested: they also said the money arrived. pending/failed: a UPI that is not (yet) money. unsupported: a mode Tarazu does not offer. */
export type PaymentEntity = { type: "PAYMENT_MODE"; span: Span; mode: PaymentMode | "unsupported"; brand?: string; status: "stated" | "attested" | "pending" | "failed" | "unknown"; resolution: Resolution };

export type ProductCandidate = { productId: string; name: string; variant?: string; via: "id" | "barcode" | "shop_alias" | "local_name" | "public_catalogue" | "fuzzy"; gtin14?: string; local: boolean; packHint?: string };
export type ProductMention = { type: "PRODUCT"; span: Span; candidates: ProductCandidate[]; chosen?: ProductCandidate; resolution: Resolution; /** a public catalogue hit is a suggestion; it needs a person to create a local product */ needsLocalProduct?: boolean };
export type CustomerCandidate = { customerId: string; name: string; via: "id" | "alias" | "full_name" | "fuzzy" };
export type CustomerMention = { type: "CUSTOMER"; span: Span; candidates: CustomerCandidate[]; chosen?: CustomerCandidate; resolution: Resolution };

export type DatePrecision = "day" | "month" | "year" | "unknown" | "conflicting";
export type DateEntity = { type: "DATE"; span: Span; precision: DatePrecision; year?: number; month?: number; day?: number; iso?: string; relative?: "today" | "yesterday" | "tomorrow" | "day_before_yesterday" | "day_after_tomorrow"; ambiguous?: boolean; reasons: string[]; resolution: Resolution };
export type ExpiryEntity = { type: "EXPIRY"; span: Span; date: DateEntity; kind: "expiry" | "best_before" | "manufactured" };
export type BatchEntity = { type: "BATCH"; span: Span; id: string };
export type BarcodeEntity = { type: "BARCODE"; span: Span; digits: string; valid: boolean; gtin14?: string; problem?: string; gs1?: { batch?: string; expiryYymmdd?: string }; resolution: Resolution };

export type ValidationCode =
  | NumericProblem | "missing_product" | "ambiguous_product" | "missing_customer" | "ambiguous_customer" | "missing_quantity" | "invalid_quantity" | "missing_payment_mode" | "payment_mode_unsupported" | "upi_not_confirmed" | "upi_pending" | "upi_failed"
  | "bengali_writes_disabled" | "ambiguous_amount" | "amount_role_unclear" | "incompatible_entities" | "multiple_interpretations" | "read_intent_conflict" | "read_intent_ambiguous" | "nothing_to_cancel" | "stale_context" | "unsupported_command" | "association_unclear" | "customer_required_for_udhaar" | "unauthorized_customer" | "date_ambiguous" | "expiry_conflict" | "batch_unclear" | "barcode_invalid" | "needs_variant" | "needs_local_product" | "safety_refused" | "price_mismatch" | "amount_unit_suspicious" | "payment_mode_conflict" | "backdate_unsupported" | "draft_mismatch" | "missing_amount";
export type ValidationError = { code: ValidationCode; params: Record<string, string | number | boolean | null> };
export type Clarification = { version: typeof B2_VERSION; code: ValidationCode; params: Record<string, string | number | boolean | null>; question: Text3; replyLang: Lang; options?: { id: string; label: string }[]; slot?: string; /** the person wrote Bengali: show `question.bn` when present (otherwise the Hindi text) */ script?: "bn" };

/** One product line as the entity binder understood it. */
export type LineBinding = { product: ProductMention; quantity?: QuantityEntity; baseQty?: number; unitPrice?: MoneyEntity; lineTotal?: MoneyEntity; how: "adjacent_pair" | "explicit_connector" | "single_product_single_quantity" };
export type Association = {
  version: typeof B2_VERSION; customer?: CustomerMention; lines: LineBinding[]; payment?: PaymentEntity; amounts: MoneyEntity[]; date?: DateEntity; expiry?: ExpiryEntity; batch?: BatchEntity; barcode?: BarcodeEntity;
  errors: ValidationError[]; complete: boolean;
};

export type PendingDraft = {
  version: typeof B2_VERSION; draftId: string; shopId: string; deviceId: string; actorId: string; createdAt: number; expiresAt: number; seq: number;
  intent: string | null; slots: Record<string, unknown>; asked: string | null; /** the sentence(s) it was built from, for audit */ utterances: string[];
};
export type TransactionProposal = { version: typeof B2_VERSION; intent: string; slots: Record<string, unknown>; safetyProof: string; association: Association; lang: Lang; /** B2.6 (additive, optional): the validated transaction contract, tarazu.tx/1 */ transaction?: ValidatedTransaction };
export type B2Result =
  | { version: typeof B2_VERSION; status: "proposal"; proposal: TransactionProposal }
  | { version: typeof B2_VERSION; status: "read"; proposal: TransactionProposal; /** set when this was a cancellation and an unfinished draft was dropped; nothing in the ledger changed */ cancelledDraft?: boolean; /** how the question was put, for wording the answer */ ask?: ReadAsk }
  | { version: typeof B2_VERSION; status: "clarify"; clarification: Clarification; association?: Association; draft?: PendingDraft }
  | { version: typeof B2_VERSION; status: "refused"; code: ValidationCode | string; reasons: string[]; clarification: Clarification };
