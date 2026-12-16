/**
 * Asking the assistant what a product is.
 *
 * ── WHY THIS IS NARROW ───────────────────────────────────────────────
 *
 * The text this produces goes under a product's name on a quotation that
 * a customer reads and an accounts team files. "Includes 1 TB of OneDrive
 * per user" is not a description, it is a REPRESENTATION — if it is wrong,
 * somebody buys on it. So the prompt is written to make the assistant
 * refuse rather than guess, the answer is cleaned rather than trusted,
 * and what comes back is marked on the line as a draft until a person has
 * read it.
 *
 * WHAT IT IS NOT ALLOWED TO SAY is as important as what it is: no price,
 * no discount, no delivery time, no claim about what TechZoid will do.
 * Those are commitments, and the only place they may come from is a
 * person.
 *
 * ── WHY IT IS STILL WORTH HAVING ─────────────────────────────────────
 *
 * The alternative in practice is not a careful paragraph — it is the
 * licence shape ("1 Year · Annual · Subscription"), or an empty box, or
 * the same three lines retyped slightly differently every time. A draft
 * that a salesperson reads and corrects beats all three, and the ones
 * worth keeping go into Settings → Product features, where they are
 * written once and never asked for again.
 */

export interface ProductToDescribe {
  name: string;
  brand?: string;
  sku?: string;
  /** "P1Y", "Annual", "Subscription" — the shape of the licence, which
   *  tells the assistant which edition it is being asked about. */
  licence?: string;
}

/** The longest draft worth putting in the box. Beyond this it stops being
 *  a specification and becomes a brochure, and it pushes the items table
 *  onto another page. */
export const MAX_DRAFT_CHARS = 700;

export const SPEC_SYSTEM = [
  "You write the specification line that sits under a product's name on a reseller's quotation in India.",
  "",
  "Write one paragraph of plain prose describing what the named product includes: its headline",
  "capabilities, the limits that matter (storage, seats, users), and anything commonly assumed to be",
  "included that is not. Plain English, no marketing adjectives, no bullet points, no headings, no",
  "markdown, no opening phrase such as 'Here is' — the paragraph itself and nothing else.",
  "",
  "RULES THAT MATTER MORE THAN BEING HELPFUL:",
  "- State only what is standard and well established for the exact product named. Never guess a figure.",
  "  If you are unsure which edition is meant, or you do not know the product, reply with exactly: UNKNOWN",
  "- Never state a price, a discount, a currency amount, a delivery time, or anything about what the",
  "  seller will do. Those are commitments and they do not come from you.",
  "- Never promise support, warranty, or service levels.",
  "- Do not name the seller or the customer.",
  `- At most ${MAX_DRAFT_CHARS} characters.`,
].join("\n");

/** What the assistant is asked about one product. */
export function specQuestion(p: ProductToDescribe): string {
  const lines = [`Product: ${(p.name ?? "").trim()}`];
  if ((p.brand ?? "").trim()) lines.push(`Brand: ${(p.brand ?? "").trim()}`);
  if ((p.sku ?? "").trim()) lines.push(`Part number: ${(p.sku ?? "").trim()}`);
  if ((p.licence ?? "").trim()) lines.push(`Licence: ${(p.licence ?? "").trim()}`);
  lines.push("", "Describe this product for the quotation.");
  return lines.join("\n");
}

/** Worth asking about at all. A two-word service line is not. */
export function worthAsking(p: ProductToDescribe): boolean {
  const name = (p.name ?? "").trim();
  return name.length >= 6 && /[a-z]/i.test(name);
}

const REFUSALS = /^(unknown|i (do not|don't) know|i'm not sure|i am not sure|sorry\b)/i;
/* A currency amount anywhere in the draft. The assistant is told not to
   quote prices; this is what makes the instruction count. */
const MONEY = /(?:₹|\brs\.?\s*\d|\$\s*\d|\busd\b|\binr\b|\bper month for\b|\bcosts?\s+\d)/i;

/**
 * What is safe to put in the box, or "" to leave it alone.
 *
 * STRIPS THE SHAPE OF AN ANSWER rather than the content: a preamble line,
 * markdown emphasis, bullet characters, surrounding quotes. REJECTS
 * outright anything that refused, anything empty, and anything carrying a
 * price — a wrong figure in that box is worse than an empty one.
 */
export function cleanDraft(raw: unknown): string {
  let text = String(raw ?? "").replace(/\r/g, "").trim();
  if (!text) return "";

  /* Markdown the box cannot render and nobody asked for. */
  text = text
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^[-*•]\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/[*_`]/g, "")
    .trim();

  /* A preamble line, where one survived the system prompt. */
  text = text.replace(/^(here(?:'s| is)[^\n:]*:|description:|specification:)\s*/i, "").trim();
  /* A heading on its own line — what "## Specification" leaves behind
     once the hashes are gone. A first line too short to be a sentence
     and not ending like one is a label, not the answer. */
  const firstBreak = text.indexOf("\n");
  if (firstBreak > 0 && firstBreak < 40 && !/[.!?:]$/.test(text.slice(0, firstBreak).trim())) {
    text = text.slice(firstBreak + 1).trim();
  }
  /* Quotes wrapped round the whole answer. */
  if (text.length > 1 && /^["“]/.test(text) && /["”]$/.test(text)) text = text.slice(1, -1).trim();

  if (!text || REFUSALS.test(text)) return "";
  if (MONEY.test(text)) return "";
  if (text.length < 40) return "";

  /* One paragraph. A draft that ran on gets cut at a sentence end rather
     than mid-word. */
  if (text.length > MAX_DRAFT_CHARS) {
    const cut = text.slice(0, MAX_DRAFT_CHARS);
    const stop = cut.lastIndexOf(". ");
    text = (stop > 200 ? cut.slice(0, stop + 1) : cut).trim();
  }
  return text;
}

/**
 * May this draft still be put on this line?
 *
 * BY THE TIME AN ANSWER COMES BACK, A SECOND HAS PASSED and the line may
 * be somebody else's problem: they have typed their own specification,
 * they have chosen a different product, or the line has gone. Each of
 * those makes the draft wrong, and a draft that lands on the wrong line
 * is worse than no draft at all — it is a description of one product
 * under the name of another, on a document going to a customer.
 *
 * The product's name is the identity being checked: it is what was
 * asked about, and it is what the reader of the box will see above it.
 */
export function draftStillWanted(
  line: { desc?: string; subDesc?: string; specsAuto?: boolean } | undefined,
  askedAbout: string,
): boolean {
  if (!line) return false;
  if ((line.desc ?? "").trim() !== (askedAbout ?? "").trim()) return false;
  /* Something is in the box. Only text this put there may be replaced. */
  if ((line.subDesc ?? "").trim() !== "" && !line.specsAuto) return false;
  return true;
}
