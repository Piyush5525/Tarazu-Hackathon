// The ONLY shape Tara's language understanding may produce. Text in, allowlisted intent + raw text slots out.
// No amounts are computed here and no ids are chosen: that is trusted code's job after the person confirms.
import { z } from "zod";

export const INTENTS = ["sale", "credit_sale", "payment_received", "stock_in", "lookup_dues", "lookup_stock", "daily_summary", "low_stock", "explain_conflict", "clarify", "cancel", "unknown"] as const;
export type Intent = (typeof INTENTS)[number];

export const ParsedSchema = z.object({
  intent: z.enum(INTENTS),
  customerText: z.string().max(80).nullable().default(null),
  items: z.array(z.object({ productText: z.string().max(80), quantityText: z.string().max(40).nullable().default(null), unit: z.string().max(20).nullable().default(null) })).max(20).default([]),
  amountText: z.string().max(40).nullable().default(null),
  needsClarification: z.boolean().default(false),
});
export type Parsed = z.infer<typeof ParsedSchema>;

/** JSON schema handed to Ollama's `format` so output is constrained at decode time (and then validated again with zod). */
export const OLLAMA_FORMAT = {
  type: "object",
  properties: {
    intent: { type: "string", enum: [...INTENTS] },
    customerText: { type: ["string", "null"] },
    items: { type: "array", items: { type: "object", properties: { productText: { type: "string" }, quantityText: { type: ["string", "null"] }, unit: { type: ["string", "null"] } }, required: ["productText", "quantityText", "unit"] } },
    amountText: { type: ["string", "null"] },
    needsClarification: { type: "boolean" },
  },
  required: ["intent", "customerText", "items", "amountText", "needsClarification"],
} as const;
