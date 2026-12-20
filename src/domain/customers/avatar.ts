/**
 * The two letters in a tinted square at the head of a customer row.
 *
 * It is here, and tested, because a row of initials is only useful if the
 * same company gets the same square every time: a colour picked from the
 * row's position changes the moment somebody sorts or filters, and then
 * the thing that was helping you find Acme is actively misleading you.
 */

/** OBJ-1 to OBJ-7 in the design tokens. */
export const OBJ_TONES = 7;

/**
 * Up to two letters, from the first two words that have one.
 *
 * `\p{M}` is in the keep-set alongside `\p{L}`: a vowel sign in Devanagari
 * is a MARK, not a letter, so stripping marks turned "भारत" into four
 * separate one-character words and the initials came out as the first two
 * letters of the first word.
 *
 * "M/s." — Messrs — is dropped. It leads a great many Indian company
 * names and says nothing about which one this is; left in, every third
 * row on the screen was a square reading "MS".
 */
export function initialsOf(name: string | null | undefined): string {
  const words = String(name ?? "")
    .replace(/^\s*m\s*\/?\s*s\.?\s+/i, " ")
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const letters = words.map((w) => w[0]).filter(Boolean).slice(0, 2).join("");
  if (letters) return letters.toUpperCase();
  // A record with a name made entirely of punctuation still needs a square.
  return "?";
}

/**
 * Which of the seven tints this name takes. Stable for a given name and
 * nothing else: no counter, no index, no Math.random.
 */
export function toneOf(name: string | null | undefined): number {
  const key = String(name ?? "").trim().toLowerCase();
  if (!key) return 1;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) % 1000003;
  }
  return (hash % OBJ_TONES) + 1;
}
