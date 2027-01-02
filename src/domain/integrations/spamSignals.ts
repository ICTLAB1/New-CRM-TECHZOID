/**
 * What makes a business email look like bulk mail.
 *
 * ── WHY THIS IS A MODULE AND NOT A ONE-OFF READ-THROUGH ──────────────
 *
 * Asked for: "also, check all spam keywords". A check done once is true
 * once. Copy gets written every month — a new follow-up tone, a festival
 * greeting, a renewal notice — and the phrase that tips a quotation into
 * the junk folder will be added by somebody who had no idea it was one.
 * So the rules live here and the test beside this file reads the real
 * outbound copy through them.
 *
 * ── THE HARD PART IS NOT THE LIST, IT IS THE RESTRAINT ───────────────
 *
 * Most "spam word" lists on the internet are useless to an IT reseller
 * because they ban the vocabulary of the trade. "Price", "offer",
 * "discount", "quotation", "free" (as in "toll-free" or "licence-free"),
 * "valid until", "order" — a quotation is MADE of those words, and a
 * checker that flags them would be switched off within a week, which is
 * worse than no checker.
 *
 * What filters actually react to is not the noun. It is the
 * CONSTRUCTION: urgency the reader did not ask for, a superlative about
 * a price, a command to click, a promise with no body behind it, and
 * shouting. "Best price" is a claim; "our price for this configuration"
 * is a fact. Only the claim is here.
 *
 * ── AND THE SHAPE MATTERS AS MUCH AS THE WORDS ───────────────────────
 *
 * A message can contain no flagged phrase at all and still be filed as
 * bulk because it is mostly pictures, mostly capitals, or mostly links.
 * Those are counted too, below.
 *
 * NOTHING HERE BLOCKS A SEND. It reports. A salesperson who genuinely
 * needs to write "limited stock" must be able to; the point is that
 * nobody writes it by accident in a template that goes to everybody.
 */

export interface SpamFlag {
  /** The phrase or measurement that tripped. */
  readonly found: string;
  /** Why a filter cares, in words a salesperson can act on. */
  readonly why: string;
  /** "high" — well-known filter bait. "medium" — adds up with others. */
  readonly weight: "high" | "medium";
}

/**
 * Phrases that read as bulk advertising wherever they appear.
 *
 * Each is a CONSTRUCTION, not a word of the trade. Matched
 * case-insensitively on word boundaries.
 */
const PHRASES: ReadonlyArray<readonly [RegExp, string, "high" | "medium"]> = [
  /* ── manufactured urgency ─────────────────────────────────────── */
  [/\bact now\b/i, "manufactured urgency — the customer decides the timing", "high"],
  [/\bact immediately\b/i, "manufactured urgency", "high"],
  [/\border now\b/i, "a command to buy; say what the next step is instead", "high"],
  [/\bbuy now\b/i, "a command to buy", "high"],
  [/\bapply now\b/i, "a command, typical of bulk advertising", "medium"],
  [/\blimited time\b/i, "a deadline the customer did not agree to", "high"],
  [/\blimited offer\b/i, "classic advertising construction", "high"],
  [/\bexpires? (?:today|tonight|soon)\b/i, "artificial deadline", "high"],
  [/\bhurry\b/i, "pressure language", "high"],
  [/\bdon'?t miss\b/i, "pressure language", "high"],
  [/\blast chance\b/i, "pressure language", "high"],
  [/\bwhile stocks last\b/i, "advertising construction", "medium"],

  /* ── superlatives about price ─────────────────────────────────── */
  [/\bbest price\b/i, "an unprovable claim; quote the actual price", "high"],
  [/\blowest price\b/i, "an unprovable claim", "high"],
  [/\bcheapest\b/i, "an unprovable claim, and it reads badly besides", "high"],
  [/\bunbeatable\b/i, "an unprovable claim", "high"],
  [/\bbest (?:deal|rate|offer)\b/i, "an unprovable claim", "high"],
  [/\bprice guarantee(?:d)?\b/i, "a guarantee a reseller cannot give", "medium"],
  [/\brock bottom\b/i, "advertising construction", "medium"],

  /* ── the classic filter bait ──────────────────────────────────── */
  [/\bclick here\b/i, "name the destination instead — 'view your quotation'", "high"],
  [/\bclick below\b/i, "name the destination instead", "high"],
  [/\b100% (?:free|guaranteed|satisfied)\b/i, "near-universal filter bait", "high"],
  [/\brisk[- ]free\b/i, "near-universal filter bait", "high"],
  [/\bno obligation\b/i, "advertising construction", "medium"],
  [/\bno credit check\b/i, "finance-scam vocabulary", "high"],
  [/\bspecial promotion\b/i, "advertising construction", "medium"],
  [/\bexclusive (?:deal|offer)\b/i, "advertising construction", "medium"],
  [/\bonce in a lifetime\b/i, "advertising construction", "high"],
  [/\bcongratulations\b/i, "prize-scam vocabulary", "medium"],
  [/\byou (?:have won|are a winner)\b/i, "prize-scam vocabulary", "high"],
  [/\bearn (?:money|cash)\b/i, "scam vocabulary", "high"],
  [/\bthis is not spam\b/i, "only spam says this", "high"],
  [/\bremove me\b/i, "bulk-mail vocabulary", "medium"],

  /* ── impersonal openings ──────────────────────────────────────── */
  [/\bdear (?:friend|customer|sir\/madam|sir or madam|valued customer)\b/i,
    "an opening that announces we do not know who we are writing to", "medium"],

  /* ── money shouting ───────────────────────────────────────────── */
  [/\$\$+/, "repeated currency symbols", "high"],
  [/₹₹+/, "repeated currency symbols", "high"],
  [/\bcash bonus\b/i, "scam vocabulary", "high"],
];

/** Words that are fine in a letter and bait in a subject line. */
const SUBJECT_ONLY: ReadonlyArray<readonly [RegExp, string, "high" | "medium"]> = [
  [/\bfree\b/i, "'free' in a subject line is heavily weighted, whatever it means", "medium"],
  [/\burgent\b/i, "'urgent' in a subject line is heavily weighted", "high"],
  [/\breminder\b.*\breminder\b/i, "repeated words read as generated", "medium"],
  [/\bre:\s*/i, "a fake 'Re:' on a message that is not a reply", "high"],
  [/\bfwd:\s*/i, "a fake 'Fwd:' on a message that was not forwarded", "high"],
];

/** Collapse entities and tags so the words are scanned, not the markup. */
export function visibleText(html: string): string {
  return String(html ?? "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Every phrase in a body of copy that a filter is known to react to.
 *
 * @param text  the words — pass HTML through visibleText first
 */
export function spamPhrases(text: string): SpamFlag[] {
  const body = String(text ?? "");
  const out: SpamFlag[] = [];
  for (const [re, why, weight] of PHRASES) {
    const hit = re.exec(body);
    if (hit) out.push({ found: hit[0], why, weight });
  }
  return out;
}

/** The same, for the things only a subject line is judged on. */
export function subjectProblems(subject: string): SpamFlag[] {
  const line = String(subject ?? "");
  const out: SpamFlag[] = [...spamPhrases(line)];

  for (const [re, why, weight] of SUBJECT_ONLY) {
    const hit = re.exec(line);
    if (hit) out.push({ found: hit[0].trim(), why, weight });
  }

  if (/[!]{2,}/.test(line)) {
    out.push({ found: "!!", why: "more than one exclamation mark", weight: "high" });
  }
  if (shouting(line)) {
    out.push({ found: line, why: "mostly capitals", weight: "high" });
  }
  if (line.length > 78) {
    out.push({
      found: `${line.length} characters`,
      why: "a subject over ~78 characters is truncated everywhere and reads as generated",
      weight: "medium",
    });
  }
  return out;
}

/**
 * Whether a run of text is mostly capitals.
 *
 * SHORT STRINGS ARE EXEMPT. "GST", "PAN", "CIN", "INR" and a quotation
 * number are all legitimately upper case, and a rule that cannot tell
 * them from shouting is a rule that gets ignored.
 */
export function shouting(text: string): boolean {
  /* ONLY REAL WORDS ARE JUDGED.
     A registration line — "GSTIN 07AAGCT9158R1Z0 · PAN AAGCT9158R · CIN
     U72900DL2016PTC302635" — is almost entirely capitals and is not
     shouting at anybody. Counting raw letters called it shouting, which
     would have flagged the footer of every invoice the company sends.

     So: drop anything containing a digit (an identifier, not a word),
     then keep words of four letters or more. GSTIN, PAN, CIN, INR and a
     quotation number all fall out, and what is left is prose. */
  const words = String(text ?? "")
    .split(/\s+/)
    .filter((w) => !/\d/.test(w))
    .map((w) => w.replace(/[^A-Za-z]/g, ""))
    .filter((w) => w.length >= 4);

  /* Too little prose to have an opinion about. */
  if (words.length < 5) return false;

  const caps = words.filter((w) => w === w.toUpperCase()).length;
  return caps / words.length > 0.6;
}

/**
 * The shape of the message, which filters weigh as heavily as the words.
 *
 * A quotation is correspondence. The further it drifts from "a letter
 * with a document attached" towards "a page of pictures and buttons",
 * the more it is treated as bulk — whatever it says.
 */
export interface ShapeReport {
  readonly htmlBytes: number;
  readonly textBytes: number;
  readonly images: number;
  readonly links: number;
  /** HTML bytes per byte of plain text. Above ~25 looks like a newsletter. */
  readonly ratio: number;
  readonly problems: SpamFlag[];
}

export function messageShape(html: string, text: string): ShapeReport {
  const htmlBytes = byteLength(html);
  const textBytes = byteLength(text);
  const images = (String(html ?? "").match(/<img\b/gi) ?? []).length;
  const links = (String(html ?? "").match(/<a\b/gi) ?? []).length;
  const ratio = textBytes > 0 ? htmlBytes / textBytes : Infinity;

  const problems: SpamFlag[] = [];

  if (textBytes === 0) {
    problems.push({
      found: "no plain-text part",
      why: "HTML with no text alternative is the single strongest bulk signal there is",
      weight: "high",
    });
  } else if (ratio > 25) {
    problems.push({
      found: `${ratio.toFixed(0)}:1 html to text`,
      why: "the HTML says far more than the words do, which is what a newsletter looks like",
      weight: "high",
    });
  }

  if (images > 6) {
    problems.push({
      found: `${images} images`,
      why: "a transactional message carrying this much artwork reads as advertising",
      weight: "medium",
    });
  }

  if (links > 12) {
    problems.push({
      found: `${links} links`,
      why: "many outbound links on one message is a bulk-mail signal",
      weight: "medium",
    });
  }

  return { htmlBytes, textBytes, images, links, ratio, problems };
}

/** Bytes, not characters — a rupee sign is three of them. */
function byteLength(value: string): number {
  return new TextEncoder().encode(String(value ?? "")).length;
}
