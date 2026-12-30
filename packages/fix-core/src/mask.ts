import { encode, splitFields } from "./codec.ts";

export type MaskMode = "full" | "last4";
export interface MaskRule {
  tag: number;
  mode: MaskMode;
}
/** Credentials are always fully hidden; account identifiers keep their last characters so logs stay usable. */
export const DEFAULT_MASK_RULES: readonly MaskRule[] = [
  { tag: 554, mode: "full" }, // Password
  { tag: 925, mode: "full" }, // NewPassword
  { tag: 1402, mode: "full" }, // EncryptedPassword
  { tag: 1404, mode: "full" }, // EncryptedNewPassword
  { tag: 96, mode: "full" }, // RawData: carries passwords on some FIX 4.2 logons
  { tag: 89, mode: "full" }, // Signature
  { tag: 553, mode: "last4" }, // Username
  { tag: 1, mode: "last4" }, // Account
  { tag: 79, mode: "last4" }, // AllocAccount
  { tag: 109, mode: "last4" }, // ClientID
  { tag: 440, mode: "last4" }, // ClearingAccount
  { tag: 448, mode: "last4" }, // PartyID
];

/** Same-length masking, so length-prefixed data fields stay parseable. */
export function maskValue(value: string, mode: MaskMode): string {
  if (mode === "full" || value.length <= 4) return "*".repeat(value.length);
  return "*".repeat(value.length - 4) + value.slice(-4);
}

/** Masks a framed message and recalculates its CheckSum. */
export function maskMessage(bytes: string, rules: readonly MaskRule[] = DEFAULT_MASK_RULES): string {
  const byTag = new Map(rules.map((r) => [r.tag, r.mode]));
  const { fields } = splitFields(bytes);
  if (!fields.some((f) => byTag.has(f.tag))) return bytes;
  const begin = fields.find((f) => f.tag === 8)?.value ?? "";
  return encode(begin, fields.map((f) => [f.tag, byTag.has(f.tag) ? maskValue(f.value, byTag.get(f.tag)!) : f.value] as const));
}
