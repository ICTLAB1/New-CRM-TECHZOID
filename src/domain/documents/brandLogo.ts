/**
 * Which brand's logo belongs on a quotation line.
 *
 * WHY THIS IS NOT A LOOKUP. It used to be one: `logos[cell.trim().toLowerCase()]`,
 * which prints a logo for "HP" and nothing at all for "HP Inc", "Hewlett
 * Packard", or "HP " with a stray space. Nobody types a brand column the
 * same way twice, so a quotation came out with a logo on some rows and
 * plain text on others and no way to tell why.
 *
 * ── THE RULES, AND WHY EACH IS DELIBERATELY CAUTIOUS ─────────────────
 *
 * These are other companies' trademarks going on a document a customer
 * reads. Every rule below trades a missed logo for a wrong one, because a
 * missing logo is a line that prints its text — which is exactly what the
 * document did before this existed — and a wrong one is TechZoid putting
 * Adobe's mark against somebody else's product.
 *
 * 1. WHOLE WORDS ONLY. "hp" matches the cell "HP Inc" and never "SHP" or
 *    "Graphpad". Substring matching on two-letter brands is how a logo
 *    lands on a line that has nothing to do with it.
 *
 * 2. AN EXPLICIT ALIAS LIST, not cleverness. Every spelling that resolves
 *    is written down and reviewed, like the WhatsApp template list. There
 *    is no stemming, no edit distance and no "close enough": a brand that
 *    is not on the list prints its text.
 *
 * 3. TWO BRANDS NAMED, NO LOGO. "Adobe licences for Microsoft 365" names
 *    two companies and there is one cell to draw in. Picking either is a
 *    coin toss that misattributes a trademark, so the text stands.
 *
 * 4. HPE IS NOT HP. Hewlett Packard Enterprise split from HP Inc in 2015
 *    and they are separate companies with separate marks. "HPE" resolves
 *    to nothing rather than to HP's logo.
 *
 * THE ARTWORK IS SUPPLIED, NEVER DRAWN. Each key here must have a file in
 * brand-assets/ that the company provided — see public/brand/README.md.
 * Adding a key with no artwork behind it does nothing except make this
 * list a lie, and `brandLogo.test.ts` fails if a key has no asset.
 */

/**
 * Every spelling that resolves to a brand, by the asset key it resolves to.
 *
 * REVIEWED BY HAND. Adding a line here puts another company's trademark on
 * a customer-facing document, so it is a decision somebody makes, not one
 * a heuristic makes for them.
 */
export const BRAND_ALIASES: Readonly<Record<string, readonly string[]>> = {
  /* HP Inc. NOT "hpe" — see rule 4. */
  /* "hewlett-packard" is not listed separately: normaliseBrand turns the
     hyphen into a space, so it is already this entry. */
  hp: ["hp", "hp inc", "hewlett packard"],
  acer: ["acer"],
  /* CISCO DRAWS THE PARTNER BADGE, not a plain Cisco mark, because the
     partner artwork is the only Cisco file the company supplied. That is
     not ideal — a badge saying what TechZoid IS sits oddly against a
     product row, where the other five show the maker's own logo — but the
     alternative is drawing a Cisco mark here, and other companies'
     trademarks are supplied, never reconstructed (public/brand/README.md).
     Replace brand-assets/Cisco_Partner_Supplied_Reference.png with a plain
     Cisco logo if one is supplied, and this row joins the others. */
  cisco: ["cisco", "cisco systems"],
  /* Microsoft's own mark. The Solutions Partner badge is a different asset
     and belongs on the letterhead, not against a product row. */
  microsoft: ["microsoft", "microsoft corporation", "msft"],
  adobe: ["adobe", "adobe inc", "adobe systems"],
  autodesk: ["autodesk", "autodesk inc"],
};

/**
 * Normalise a brand cell for comparison.
 *
 * Case and punctuation go; the words and their order stay. "Hewlett-Packard"
 * and "hewlett packard" are the same name typed two ways, and "HP  Inc "
 * is the same name typed carelessly.
 */
export function normaliseBrand(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    /* Keep alphanumerics; everything else becomes a gap. A hyphen inside a
       name is a space, not a join: "hewlett-packard" has to read as two
       words so the alias written with a space also matches. */
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** The alias list as word arrays, built once. */
const PREPARED: ReadonlyArray<{ key: string; words: string[] }> = Object.entries(BRAND_ALIASES)
  .flatMap(([key, aliases]) =>
    aliases.map((alias) => ({ key, words: normaliseBrand(alias).split(" ").filter(Boolean) })),
  )
  /* Longest alias first, so "cisco systems" is considered before "cisco".
     Both resolve to the same key, so this changes nothing today — it is
     here so that adding two brands whose names overlap cannot silently
     start matching the shorter one. */
  .sort((a, b) => b.words.length - a.words.length);

/** Does `words` contain `needle` as a run of whole words? */
function containsRun(words: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > words.length) return false;
  for (let i = 0; i + needle.length <= words.length; i += 1) {
    let hit = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (words[i + j] !== needle[j]) { hit = false; break; }
    }
    if (hit) return true;
  }
  return false;
}

/**
 * The asset key for a brand cell, or "" when nothing resolves.
 *
 * Returns a KEY, not artwork: the preview and the PDF hold the same logos
 * in different shapes — an `<img src>` against pixel dimensions jsPDF
 * needs — and both looking up the same key is what keeps the screen and
 * the printed page showing the same thing.
 */
export function brandKeyFor(cell: string): string {
  const words = normaliseBrand(cell).split(" ").filter(Boolean);
  if (words.length === 0) return "";

  const hits = new Set<string>();
  for (const { key, words: needle } of PREPARED) {
    if (containsRun(words, needle)) hits.add(key);
  }

  /* Rule 3: one brand or none. */
  return hits.size === 1 ? [...hits][0]! : "";
}

/**
 * The logo for a brand cell, from whichever map the caller holds.
 *
 * Falls back to the cell's own text by returning undefined, which is what
 * both renderers already do for an unknown brand — so a brand nobody has
 * artwork for keeps printing exactly as it does today.
 */
export function brandLogoFor<T>(
  cell: string,
  logos: Readonly<Record<string, T>>,
): T | undefined {
  const key = brandKeyFor(cell);
  return key ? logos[key] : undefined;
}
