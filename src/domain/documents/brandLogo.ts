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
  );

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
export function brandKeyFor(cell: string, extraKeys: readonly string[] = []): string {
  const words = normaliseBrand(cell).split(" ").filter(Boolean);
  if (words.length === 0) return "";

  /* A KEY IS ITS OWN ALIAS. Brands uploaded through Settings have no entry
     in the list above — nobody writes code to add one — so their key, which
     is the brand's name, is matched directly. That is what lets an admin
     add Dell or Seagate by uploading the vendor's artwork, with no code
     change and no deploy. */
  const candidates = [
    ...PREPARED,
    ...extraKeys
      .map((key) => ({ key, words: normaliseBrand(key).split(" ").filter(Boolean) }))
      .filter((c) => c.words.length > 0 && !(c.key in BRAND_ALIASES)),
  ];

  let best = 0;
  const hits = new Set<string>();
  for (const { key, words: needle } of candidates) {
    if (!containsRun(words, needle)) continue;
    /* THE MOST SPECIFIC NAME WINS, not the first one found. An uploaded
       "Microsoft Surface" must beat the built-in "Microsoft" on a Surface
       line — otherwise adding a more exact logo makes the cell ambiguous
       and stops drawing anything, which is the opposite of what uploading
       it was for. Length is the measure because a longer name that still
       matches is strictly more of the cell's text accounted for. */
    if (needle.length > best) { best = needle.length; hits.clear(); }
    if (needle.length === best) hits.add(key);
  }

  /* Rule 3: one brand or none. Two names of EQUAL specificity — "Adobe for
     Microsoft 365" — is a genuine tie and draws nothing. */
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
  /* The map's own keys are offered as aliases, which is how a brand
     uploaded in Settings resolves without anybody editing the list above. */
  const key = brandKeyFor(cell, Object.keys(logos));
  return key ? logos[key] : undefined;
}

/**
 * Brand artwork an admin uploaded, as a logo map.
 *
 * WHERE IT COMES FROM: Settings → Document → "Brands supplied", the strip
 * that prints at the foot of a document. Each entry is a name and,
 * optionally, the vendor's own artwork. Entries with no artwork — which is
 * most of them, because a logo is a trademark and is only added when the
 * vendor supplies the file — are skipped here and keep printing their name
 * on the line, exactly as an unknown brand does.
 *
 * SETTINGS BEATS THE SHIPPED SEED, deliberately. An admin who uploads a
 * newer HP logo has said what HP should look like on their documents, and
 * a build-time constant quietly winning over that is the bug. The caller
 * spreads this map last.
 *
 * AN UPLOAD WHOSE LABEL IS EXACTLY A BRAND WE KNOW REPLACES THAT BRAND'S
 * ARTWORK. "Hewlett-Packard" is a spelling of HP, so uploading it is how an
 * admin puts a newer HP logo on their documents.
 *
 * AN UPLOAD WHOSE LABEL SAYS MORE THAN THE BRAND GETS ITS OWN ENTRY.
 * "Microsoft Surface" and "Cisco Partner" each contain a brand we know, but
 * they are not that brand: collapsing them would put the Surface logo on
 * every Microsoft 365 line. They match only cells carrying the whole name,
 * and because the most specific name wins they take precedence over the
 * plain brand where both fit — which is the point of adding them.
 */
export function uploadedBrandLogos(
  entries: unknown,
): Record<string, { src: string; w: number; h: number }> {
  const out: Record<string, { src: string; w: number; h: number }> = {};
  if (!Array.isArray(entries)) return out;

  for (const raw of entries) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const label = String(item["label"] ?? item["name"] ?? "").trim();
    const src = String(item["data"] ?? item["logo"] ?? "");
    if (!label || !src) continue;

    const norm = normaliseBrand(label);
    if (!norm) continue;
    /* Exactly a known spelling → that brand. Anything longer → its own
       entry. `brandKeyFor` alone would collapse both, because it answers
       "which brand is named in here", and "Microsoft Surface" names
       Microsoft. */
    const known = brandKeyFor(label);
    const isExactly = known
      ? (BRAND_ALIASES[known] ?? []).some((alias) => normaliseBrand(alias) === norm)
      : false;
    const key = isExactly ? known : norm;

    out[key] = {
      src,
      /* The PDF needs real dimensions to place artwork without squashing
         it. An upload stored before those were recorded falls back to a
         square, which is wrong but recoverable — jsPDF given 0 draws
         nothing at all. */
      w: typeof item["w"] === "number" && item["w"] > 0 ? item["w"] : 100,
      h: typeof item["h"] === "number" && item["h"] > 0 ? item["h"] : 100,
    };
  }
  return out;
}
