/**
 * When a customer is told their licences are coming up for renewal.
 *
 * WHAT WAS THERE BEFORE. One WhatsApp message, exactly thirty days out, and
 * nothing by email — `renewalDueToday` in whatsappSchedule.mjs, which this
 * replaces. Thirty days is too late to be the first anybody hears of a
 * renewal worth several lakhs: the customer needs a budget cycle and the
 * salesperson needs time to quote.
 *
 * THREE STEPS: SIXTY, THIRTY, SEVEN. Sixty days is "start thinking", thirty
 * is "we need a decision", seven is "this lapses next week". Each answers a
 * different question, which is why they are steps and not retries of one.
 *
 * ── WHY EXACTLY ON THE DAY, AND NOT "WITHIN N DAYS" ──────────────────
 *
 * `daysUntil === step`, never `<=`, which is the same rule every other
 * dated message in this product follows (see whatsappSchedule.mjs). A
 * window would fire every day it was open: a subscription sixty days out
 * would be chased sixty times, and the customer would stop reading any of
 * them. The daily job runs every morning, so "exactly on the day" is what
 * makes three messages three messages.
 *
 * The cost of that choice, stated rather than hidden: a day the job does
 * not run misses that step entirely, and the next one is thirty days later.
 * That is the right trade — a missed reminder is recoverable by the account
 * owner, who is told about every one that goes out, while a customer
 * receiving the same notice every morning for two months is not.
 *
 * ── WHAT IS NEVER CHASED ─────────────────────────────────────────────
 *
 * A PERPETUAL LICENCE, by either field that can say so. It does not expire,
 * and a date left on the row is stale data rather than a deadline.
 *
 * ONE ALREADY RENEWED, CANCELLED OR EXPIRED. The question is settled; a
 * reminder afterwards reads as nobody paying attention, which is worse than
 * silence.
 *
 * ONE WHOSE RENEWAL IS MARKED LOST. Somebody decided it is not coming back,
 * and `dueForRenewal` already drops it from the renewal list on screen.
 * Chasing the customer anyway would have the CRM saying two different
 * things about one record, with the customer hearing the one nobody meant.
 *
 * ONE WITH NO CUSTOMER. There is nobody to send to, and a reminder to
 * nobody is a log line pretending to be work.
 *
 * NOTHING HERE DECIDES WHETHER IT MAY SEND. Consent, a usable number or
 * address, and the two channel switches are settled where the sending
 * happens. This answers only "is something due today, and which".
 *
 * THIS FILE IS THE ONLY DEFINITION of the three steps. It is read by the
 * daily job and by the Settings screen's copy, and renewalSchedule.test.mjs
 * fails if that copy stops naming the same numbers — a second list of steps
 * in a second language is how the CRM ends up promising one thing on screen
 * and doing another at ten in the morning.
 */

/** Days before expiry, in the order a customer meets them. */
export const RENEWAL_STEPS = [60, 30, 7];

/**
 * A licence bought outright, with no term to run out.
 *
 * BOTH FIELDS ARE HONOURED, exactly as isPerpetual does in
 * src/domain/subscriptions/expiry.ts: `type` is what a salesperson picks
 * now, `status` carried the same meaning in v1 and in every row already
 * stored. Reading only one of them is how a perpetual licence ended up
 * reporting "340 days left" from a stray expiry date nobody could see.
 */
const isPerpetual = (sub) => sub?.type === "Perpetual" || sub?.status === "Perpetual License";

/** Statuses that settle the renewal question, each with why it settles it. */
const SETTLED = {
  Renewed: "already renewed",
  Cancelled: "cancelled",
  Expired: "already expired, so a reminder is too late to be a reminder",
};

/**
 * Whether this subscription is the kind that gets chased at all.
 *
 * Returns the reason in words, not just false. The job logs it, and
 * "skipped 41 subscriptions" with no reasons is how a silently broken
 * reminder goes unnoticed for a quarter.
 *
 * @param {object} sub  the subscription's `data`, with `customerId` on it
 * @returns {{ ok: boolean, why: string }}
 */
export function chasable(sub = {}) {
  if (isPerpetual(sub)) return { ok: false, why: "perpetual licences do not renew" };
  const settled = SETTLED[String(sub.status ?? "")];
  if (settled) return { ok: false, why: settled };
  if (sub.renewalStage === "Lost") return { ok: false, why: "the renewal is marked Lost" };
  if (!String(sub.expiryDate ?? "").trim()) return { ok: false, why: "no expiry date on the record" };
  if (!String(sub.customerId ?? "").trim()) return { ok: false, why: "not linked to a customer" };
  return { ok: true, why: "" };
}

/**
 * Whole days from `today` to `expiryDate`, or null if either is unusable.
 *
 * Compared as plain dates with no clock in them, built from the string
 * parts rather than Date.parse, so a server in any timezone counts the same
 * days. The job runs on Azure in UTC and the business is in India five and
 * a half hours ahead; reading a clock would put the two on different days
 * for part of every day, and an off-by-one here moves every reminder.
 *
 * The caller passes India's date — see todayInIndia in whatsappSchedule.mjs.
 */
export function daysUntil(expiryDate, today) {
  const parse = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? "").trim());
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
  };
  const end = parse(expiryDate);
  const now = parse(today);
  if (end === null || now === null) return null;
  return Math.round((end - now) / 86_400_000);
}

/**
 * Which reminder falls today, or null.
 *
 * Returns the step rather than a boolean because the step IS the message:
 * sixty days out and seven days out say different things, and whatever
 * sends it needs to know which one it is holding.
 */
export function renewalStepDue(sub, today) {
  if (!chasable(sub).ok) return null;
  const left = daysUntil(sub.expiryDate, today);
  if (left === null) return null;
  return RENEWAL_STEPS.find((s) => s === left) ?? null;
}

/** Everything due today, with its step, in the order it was given. */
export function dueToday(subs, today) {
  const out = [];
  for (const sub of subs ?? []) {
    const step = renewalStepDue(sub, today);
    if (step) out.push({ sub, step });
  }
  return out;
}

/**
 * How each step is worded, for the customer and for the account owner.
 *
 * ONE PHRASE PER STEP, so the sixty-day notice does not read like the
 * seven-day one. "Expires in 60 days" invites a reply next quarter;
 * "expires in a week" is the one that gets acted on, and a customer who
 * receives the same sentence three times learns to ignore all three.
 *
 * NO FIGURE IN ANY OF THEM. A renewal price depends on the vendor's current
 * list, the seats actually in use and whatever was last negotiated, none of
 * which this job knows. A number in an automatic email is a quotation the
 * customer may hold us to.
 */
export const STEP_WORDING = {
  /*
   * ON DEMAND — somebody pressed Send, at whatever point in the term.
   *
   * NOT IN `RENEWAL_STEPS`, deliberately: that list is what the nightly job
   * matches days-remaining against, and a 0 in it would mail every customer
   * on the day their licence lapsed. This wording exists only for a person
   * choosing to send one.
   *
   * IT CLAIMS NO DEADLINE. The three below each name a distance — "in about
   * two months", "in a week" — which is the point of having three. An
   * on-demand send happens at 34 days, or 81, or the afternoon of a phone
   * call, so saying any of those would be untrue. It names the date instead
   * and lets the reader do the arithmetic, which is the only honest thing
   * to say when the sender picked the moment rather than the calendar.
   */
  0: {
    subject: "renewal",
    urgency: "is coming up for renewal",
    owner: "Sent by hand, outside the 60/30/7 reminders.",
  },
  60: {
    subject: "renewal coming up in about two months",
    urgency: "comes up for renewal in about two months",
    owner: "Time to confirm whether they are renewing, and to price it.",
  },
  30: {
    subject: "renewal due next month",
    urgency: "comes up for renewal next month",
    owner: "A decision is needed this month if the renewal is to be quoted and approved in time.",
  },
  7: {
    subject: "licences expire in a week",
    urgency: "expires in a week",
    owner: "Last call — after this the licences lapse and the customer loses access.",
  },
};
