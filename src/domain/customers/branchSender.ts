/**
 * Which of a company's arms a customer belongs to, and who signs for it.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * "if vikas is adding any quote or anything to customer whose chosen
 * country is UAE then the quote must go from his .ae email only and cc
 * to abhinav.jain@techzoid.ae — same vice versa for abhinav"
 *
 * The company trades in two places under two names. A customer in Dubai
 * who gets a quotation from a techzoidtechnologies.com address is being
 * quoted by the Indian company, which is the wrong entity, the wrong
 * jurisdiction and — when they reply — the wrong inbox.
 *
 * ── A BRANCH, NOT TWO NAMED PEOPLE ───────────────────────────────────
 *
 * The rule is stored as a place: a country, the mail domain that trades
 * there, and the people who work in it. Everything else falls out of
 * that. Somebody's branch address is their own mailbox on that domain,
 * so nobody has to keep a second table of who-is-also-who; and the
 * people to copy are simply the rest of the branch. A third colleague,
 * or a second country, is a Settings change rather than a deploy.
 *
 * ── IT PRE-FILLS; IT DOES NOT SEND ───────────────────────────────────
 *
 * This chooses what the send dialog opens with. A person can still
 * change the From and the Cc before pressing send, because the one case
 * no table encodes is the exception somebody is looking straight at.
 *
 * ── AND IT SAYS SO WHEN IT CANNOT DO WHAT IT PROMISED ────────────────
 *
 * The CRM can only send from a mailbox that is connected and granted.
 * Where the branch applies and no mailbox on its domain is available,
 * this returns a warning rather than quietly leaving the From on the
 * other company's address. The send is still allowed — blocking every
 * UAE quotation until a mailbox is connected would stop the work — but
 * nobody gets to not notice.
 */

export interface Branch {
  id: string;
  /** Exactly as the customer's country is stored: "United Arab Emirates". */
  country: string;
  /** The mail domain that trades there: "techzoid.ae". */
  domain: string;
  /** Everybody who works in this branch, by address. */
  people: string[];
}

export interface BranchMailbox {
  id: string;
  email: string;
  /**
   * Whether this mailbox is the signed-in person's own.
   *
   * IT DECIDES THE WHOLE THING, so it is not optional in practice. An
   * Admin's list of mailboxes they may send from includes their
   * colleagues' — that is what being an Admin means here — so matching
   * on the domain alone picked whichever techzoid.ae mailbox came
   * first. It did: a quotation Abhinav sent went out as Vikas, because
   * Vikas's was the one connected.
   *
   * Absent is treated as their own, so a caller that cannot say still
   * works; every caller in the app can say.
   */
  isMine?: boolean;
}

export interface BranchSend {
  /** The branch this customer belongs to, or null. */
  branch: Branch | null;
  /** The mailbox to open the dialog on, when there is one. */
  from: BranchMailbox | null;
  /** Addresses to add to Cc — the rest of the branch. */
  cc: string[];
  /** Why the From could not be set, or "". */
  warning: string;
}

/**
 * What the CRM starts with before anybody opens Settings.
 *
 * The two addresses in the request. Only used when NOTHING has been
 * configured: an empty list that somebody saved is a decision to have no
 * branches, and must not be quietly refilled from here.
 */
export const DEFAULT_BRANCHES: readonly Branch[] = [
  {
    id: "ae",
    country: "United Arab Emirates",
    domain: "techzoid.ae",
    people: ["vikas.g@techzoid.ae", "abhinav.jain@techzoid.ae"],
  },
];

const clean = (v: unknown): string => String(v ?? "").trim();
const lower = (v: unknown): string => clean(v).toLowerCase();

/** The domain of an address, lowercased, or "". */
export const domainOf = (email: unknown): string => lower(email).split("@")[1] ?? "";

export function readBranches(settings: Record<string, unknown> | null | undefined): Branch[] {
  const stored = settings?.["branches"];
  /* ABSENT IS NOT EMPTY. Nothing configured gets the default; a list
     somebody saved — even an empty one — is theirs. */
  if (!Array.isArray(stored)) return DEFAULT_BRANCHES.map((b) => ({ ...b, people: [...b.people] }));
  return stored
    .map((raw, i) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      return {
        id: clean(r["id"]) || `b${i + 1}`,
        country: clean(r["country"]),
        domain: lower(r["domain"]).replace(/^@/, ""),
        people: Array.isArray(r["people"]) ? r["people"].map(clean).filter(Boolean) : [],
      };
    })
    .filter((b) => b.country && b.domain);
}

/** The branch a customer in this country belongs to, or null. */
export function branchFor(country: unknown, branches: readonly Branch[]): Branch | null {
  const want = lower(country);
  if (!want) return null;
  return branches.find((b) => lower(b.country) === want) ?? null;
}

export function branchSend(opts: {
  /** The customer's country, as stored on the document or the customer. */
  country: unknown;
  settings: Record<string, unknown> | null | undefined;
  /** The mailboxes THIS person may send from — the server's own answer. */
  mailboxes: readonly BranchMailbox[];
  /** The signed-in person's usual address, so they are not copied in. */
  meEmail?: string;
}): BranchSend {
  const branch = branchFor(opts.country, readBranches(opts.settings));
  if (!branch) return { branch: null, from: null, cc: [], warning: "" };

  /* THEIR OWN MAILBOX ON THAT DOMAIN, AND NOBODY ELSE'S.
     The list handed in is every mailbox this person MAY send from, which
     for an Admin or a Manager includes their colleagues'. Matching on the
     domain alone therefore picked whichever branch mailbox happened to be
     first — and a quotation went out under somebody else's name because
     of it. "From his .ae email" means his. */
  const mine = opts.mailboxes.find(
    (m) => domainOf(m.email) === branch.domain && m.isMine !== false,
  ) ?? null;

  /* The rest of the branch. Their own branch address is left out — it is
     the From, and copying somebody on their own email is noise. */
  const skip = new Set([lower(mine?.email), lower(opts.meEmail)].filter(Boolean));
  const cc = [...new Set(branch.people.map(clean).filter((p) => p && !skip.has(p.toLowerCase())))];

  return {
    branch,
    from: mine,
    cc,
    warning: mine
      ? ""
      : `This customer is in ${branch.country}, so this should go from your own @${branch.domain} address — but you have no ${branch.domain} mailbox of your own connected here, so it will go from your usual one. Ask an admin to connect it.`,
  };
}
