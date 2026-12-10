/**
 * The .onmicrosoft.com name a customer asks for.
 *
 * ── WHAT THIS DELIBERATELY DOES NOT DO ───────────────────────────────
 *
 * It does not pretend to know Microsoft's rule. Microsoft publishes that
 * the initial domain is created at sign-up and cannot afterwards be
 * renamed or removed, and that a tenant may hold at most five
 * onmicrosoft.com domains — but not, anywhere I could find, the exact
 * character and length rule for the prefix itself. Guessing it and
 * rejecting on the guess is the worse failure of the two: a customer who
 * is told their company's own name is "invalid" stops filling the form
 * in, and we never hear why.
 *
 * So this rejects only what cannot be a DNS label under any rule —
 * empty, something other than letters, digits and hyphens, a leading or
 * trailing hyphen, over 63 characters — and otherwise accepts. Whether
 * Microsoft takes it is settled at the one moment that can actually
 * settle it, which is when we try to create the tenant. That is also why
 * the form asks for three.
 *
 * ── AND WHAT IT DOES DO ──────────────────────────────────────────────
 *
 * Takes what a person actually types. Somebody told to enter a name
 * before ".onmicrosoft.com" will paste "acme.onmicrosoft.com" about a
 * third of the time, and typing the suffix twice is not an error worth
 * making them fix by hand.
 */

/** The suffix every tenant's initial domain ends in. */
export const ONMICROSOFT_SUFFIX = ".onmicrosoft.com";

/** No DNS label may be longer than this, whatever Microsoft's own rule is. */
export const MAX_PREFIX = 63;

/**
 * What the customer typed, reduced to the prefix we would actually ask
 * Microsoft for: lower case, trimmed, with a pasted suffix and any
 * scheme or trailing slash taken off.
 */
export function normalisePrefix(typed: string): string {
  let value = String(typed ?? "").trim().toLowerCase();
  value = value.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (value.endsWith(ONMICROSOFT_SUFFIX)) {
    value = value.slice(0, -ONMICROSOFT_SUFFIX.length);
  }
  /* A pasted sign-in address — someone@acme.onmicrosoft.com. */
  const at = value.lastIndexOf("@");
  if (at >= 0) value = value.slice(at + 1).replace(new RegExp(`${ONMICROSOFT_SUFFIX}$`), "");
  return value.trim();
}

/** The full domain a prefix becomes. */
export const fullDomain = (prefix: string): string =>
  `${normalisePrefix(prefix)}${ONMICROSOFT_SUFFIX}`;

/**
 * Why this prefix cannot be asked for at all, or null if it can.
 *
 * "Can be asked for" is a far weaker claim than "Microsoft will give it
 * to you" — see the note at the top. The message is written to be read
 * by the customer, so it says what to do, not what is wrong.
 */
export function prefixProblem(typed: string): string | null {
  const value = normalisePrefix(typed);
  if (!value) return "Please enter a name.";
  if (value.length > MAX_PREFIX) {
    return `That is too long — please keep it to ${MAX_PREFIX} characters or fewer.`;
  }
  if (/[^a-z0-9-]/.test(value)) {
    return "Please use only letters, numbers and hyphens — no spaces, dots or other punctuation.";
  }
  if (value.startsWith("-") || value.endsWith("-")) {
    return "Please do not start or end with a hyphen.";
  }
  return null;
}

export const prefixIsUsable = (typed: string): boolean => prefixProblem(typed) === null;

/**
 * Three suggestions built from the company's name, offered as a starting
 * point rather than filled in.
 *
 * SUGGESTED AND NOT CHOSEN FOR THEM, because this name is permanent and
 * ends up in every one of their users' sign-in addresses. Somebody
 * glancing at a pre-filled box and pressing Next has not chosen it; a
 * name they typed, or picked by tapping, they have.
 *
 * The three are deliberately different in kind rather than three dressings
 * of one idea — the plain name, the name without its company-type words,
 * and the name with "group" — because the reason for asking three times
 * is that the first may be taken, and "acme1" is taken in the same breath
 * as "acme".
 */
const NOISE = /\b(private|public|limited|ltd|llp|pvt|company|co|inc|corporation|corp|the|and|technologies|solutions|services|enterprises|industries)\b/g;

export function suggestPrefixes(companyName: string): string[] {
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const full = clean(companyName);
  if (!full) return [];

  const words = full.split(" ").filter(Boolean);
  const core = clean(full.replace(NOISE, " ")) || full;
  const coreWords = core.split(" ").filter(Boolean);

  const joined = coreWords.join("");
  const firstWord = coreWords[0] ?? "";
  const initials = words.map((w) => w.slice(0, 1)).join("");

  const out = [
    joined,
    /* The first word alone, but only when it is a word — "D K Computers"
       would otherwise suggest "d", which is nobody's idea of a choice. */
    firstWord.length >= 3 && firstWord !== joined ? firstWord : `${joined}group`,
    initials.length >= 3 ? initials : `${joined}india`,
  ];

  return [...new Set(out.map((v) => normalisePrefix(v)))]
    /* Three characters is the floor for a suggestion. Shorter is not a
       name anybody would be given anyway, and offering it wastes one of
       the three choices the whole exercise is about. */
    .filter((v) => v.length >= 3 && prefixIsUsable(v))
    .slice(0, 3);
}

/**
 * What is wrong with the set of choices as a whole.
 *
 * The same name three times is not three choices, and it is the obvious
 * thing to do when somebody wants the form to end. Caught here, where the
 * reason for asking can be repeated, rather than by us discovering it
 * after the first choice is refused.
 */
export function choicesProblem(choices: readonly string[]): string | null {
  const given = choices.map(normalisePrefix).filter(Boolean);
  if (given.length < 2) return "Please give at least two different names.";
  if (new Set(given).size < given.length) {
    return "Please make the names different from each other — if your first choice "
      + "is taken, an identical second one will be taken too.";
  }
  return null;
}
