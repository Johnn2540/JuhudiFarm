import { randomInt } from "node:crypto";

/** Unambiguous characters only (no 0/O, 1/I/L) so refs are easy to read over the phone. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** e.g. "JUH-261202-7KQ3" (date in Africa/Nairobi time + 4 random characters). */
export function makeOrderRef(now = new Date()): string {
  const eat = new Date(now.getTime() + 3 * 3600_000); // Africa/Nairobi is UTC+3 year-round
  const yymmdd = eat.toISOString().slice(2, 10).replace(/-/g, "");
  let rand = "";
  for (let i = 0; i < 4; i++) rand += ALPHABET[randomInt(ALPHABET.length)];
  return `JUH-${yymmdd}-${rand}`;
}
