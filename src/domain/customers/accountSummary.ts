import type { CustomerProfile } from "./profile";

/**
 * The four figures at the top of a customer's account.
 *
 * WHAT THEY ARE FOR. Somebody opening a customer is usually answering one
 * of four questions — how much have we quoted them, how much have we
 * billed them, what are they running, and when does it come up for
 * renewal. All four were already on the record, spread down a page of
 * panels and only countable by reading. Counted once, here, where they can
 * be tested.
 *
 * ── WHAT IS COUNTED AND WHAT IS NOT ─────────────────────────────────
 *
 * A DRAFT IS NOT A QUOTATION. Nothing has been quoted until it was sent,
 * so a draft is left out of both the count and the value: a tile reading
 * "quoted 35 lakh" that includes two drafts nobody has seen is a figure
 * somebody will repeat in a meeting.
 *
 * A CANCELLED DOCUMENT IS NOT COUNTED either, on the same rule, and for
 * invoices this matters twice over: a cancelled invoice is not revenue and
 * it is not owed.
 *
 * ONE CURRENCY OR NONE. Values are added only when the documents agree on
 * a currency. When they do not, the count is still true and the value is
 * withheld — see `mixedCurrency` — because adding rupees to dollars
 * produces a number that is wrong in both.
 */

export interface Tally {
  count: number;
  /** Added only when every document counted shares a currency. */
  value: number;
  currency: string;
  /** The documents are in more than one currency, so `value` means nothing. */
  mixedCurrency: boolean;
}

export interface AccountSummary {
  quotes: Tally;
  invoices: Tally;
  /** Lines held, and the seats across them. */
  products: { lines: number; seats: number };
  /** The soonest term to end, expired ones first — they need it most. */
  nextRenewal: { on: string; product: string; seats: number } | null;
}

/** Nothing was ever sent, so nothing is counted. */
const NOT_SENT = new Set(["draft", "cancelled", "canceled"]);

const counts = (status: string | undefined): boolean =>
  !NOT_SENT.has(String(status ?? "").toLowerCase().trim());

/**
 * Everything billed to this customer, however it was billed.
 *
 * Read off the statement, which already folds CRM invoices and uploaded
 * bills into one list and already drops what was never sent. A
 * cancelled invoice is not billed; a written-off one is — it was
 * billed, and giving up on it does not unbill it, which is the rule
 * Statement.invoiced follows.
 */
function invoiceTally(profile: CustomerProfile): Tally {
  const statement = profile.statement;
  const charges = statement.rows.filter((r) => r.kind === "invoice");
  return {
    count: charges.length,
    value: statement.currency ? statement.invoiced : 0,
    currency: statement.currency || "INR",
    mixedCurrency: !statement.currency,
  };
}

function tally(rows: readonly { amount?: string; currency?: string; status?: string }[]): Tally {
  const live = rows.filter((r) => counts(r.status));
  const currencies = new Set(live.map((r) => r.currency || "INR"));
  const one = currencies.size <= 1;
  return {
    count: live.length,
    value: one ? Math.round(live.reduce((sum, r) => sum + (Number(r.amount) || 0), 0) * 100) / 100 : 0,
    currency: one ? ([...currencies][0] ?? "INR") : "",
    mixedCurrency: !one,
  };
}

export function accountSummary(profile: CustomerProfile): AccountSummary {
  const docs = profile.documents;

  const seats = profile.licences.reduce((n, l) => n + (Number(l.seats) || 0), 0);

  /* `renewals` is already sorted soonest first by buildCustomerProfile, and
     a term that ended last month sorts above one ending next month —
     which is right: an expired licence is the more urgent of the two. */
  const next = profile.renewals[0] ?? null;

  return {
    quotes: tally(docs.filter((d) => d.source === "quotation")),
    /* ── REPORTED: "INVOICED 0" OVER A STATEMENT SHOWING ONE ──────────
       This counted only invoices RAISED IN THE CRM. An invoice that was
       uploaded — the Tally invoice the accountant files against the
       customer — lives in `bills`, and the statement counts both. So a
       customer billed ₹2,21,250 showed "Invoiced 0 · —" directly above a
       statement reading "Billed ₹2,21,250". Two panels, one question,
       two answers.

       The statement is the one that was right, so the tile reads it.
       Counting the two lists separately here would mean two definitions
       of "invoiced" again, and the next one to drift would drift
       silently. */
    invoices: invoiceTally(profile),
    products: { lines: profile.licences.length, seats },
    nextRenewal: next
      ? { on: next.expiryDate ?? "", product: next.product, seats: Number(next.seats) || 0 }
      : null,
  };
}
