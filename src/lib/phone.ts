/** Normalises Kenyan mobile numbers to E.164 (+2547XXXXXXXX / +2541XXXXXXXX). Returns null if invalid. */
export function normalizeKenyanPhone(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, "");
  const m = /^(?:\+?254|0)?([17]\d{8})$/.exec(digits);
  return m ? `+254${m[1]}` : null;
}

/** "+254712345678" -> "0712 345 678" */
export function displayKenyanPhone(e164: string): string {
  const local = "0" + e164.replace(/^\+254/, "");
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}
