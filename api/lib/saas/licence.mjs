/**
 * What a customer's subscription allows, today.
 *
 * Pure: no database, no clock of its own. Everything that decides whether a
 * customer can work lives here so it can be tested exhaustively and read in
 * one sitting.
 *
 * THE LIFE OF A SUBSCRIPTION
 *
 *   active      inside a paid term (or a trial). Everything works.
 *   grace       the term ended up to GRACE_DAYS ago. Everything still works,
 *               and every screen carries a red "renew now" banner. A renewal
 *               that is a few days late must never stop a sales team mid-deal.
 *   readonly    the next READONLY_DAYS. They can sign in, open, search and
 *               export every record — their data is theirs — but nothing new
 *               can be saved and no email/WhatsApp/automation runs.
 *   locked      after that. Sign-in shows a "subscription ended" page; data
 *               is kept untouched until you archive the workspace.
 *   suspended   you switched them off by hand (non-payment, abuse). Same as
 *               locked, whatever the dates say.
 *   pending     a term exists but starts in the future, and nothing covers
 *               today. Same as locked until it starts.
 */

export const GRACE_DAYS = 15;
export const READONLY_DAYS = 30;
export const EXPIRY_WARNING_DAYS = 30;

const DAY = 86_400_000;

/** "2026-12-20" → whole days since the epoch, in UTC, so time zones can't move a date. */
export function dayNumber(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!m) throw new Error(`Not a date: ${iso}`);
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY);
}

export function isoFromDay(n) {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

/** Today in India, as yyyy-mm-dd. Licences turn over at Indian midnight. */
export function todayIST(now = new Date()) {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * The end date of a term that starts on `startsOn` and runs `months`
 * months: the day BEFORE the same date `months` later. 2026-01-01 for 12
 * months ends 2026-12-31. A 0-month term is a 14-day trial.
 */
export function termEnd(startsOn, months) {
  const start = dayNumber(startsOn);
  if (!months) return isoFromDay(start + 13);
  const d = new Date(start * DAY);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + Number(months), d.getUTCDate()));
  /* 31 Jan + 1 month overflows into March in JS; clamp to the month's end. */
  if (target.getUTCDate() !== d.getUTCDate()) target.setUTCDate(0);
  return isoFromDay(Math.floor(target.getTime() / DAY) - 1);
}

/**
 * @param {object} input
 * @param {Array<{plan_code:string, seats:number, starts_on:string, ends_on:string, cancelled?:boolean}>} input.subscriptions
 * @param {boolean} [input.suspended]
 * @param {string} input.today yyyy-mm-dd
 */
export function licenceState({ subscriptions = [], suspended = false, today, graceDays = GRACE_DAYS, readOnlyDays = READONLY_DAYS }) {
  const t = dayNumber(today);
  const live = subscriptions.filter((s) => !s.cancelled)
    .map((s) => ({ ...s, _s: dayNumber(s.starts_on), _e: dayNumber(s.ends_on) }))
    .sort((a, b) => a._s - b._s);

  const current = live.filter((s) => s._s <= t && t <= s._e).pop() ?? null;
  const future = live.filter((s) => s._s > t);
  const past = live.filter((s) => s._e < t);
  const last = past.length ? past.reduce((a, b) => (b._e > a._e ? b : a)) : null;

  /* The term people will see on screen: the current one, else the one that
     just ended, else the next one. */
  const shown = current ?? last ?? future[0] ?? null;
  /* A renewal booked in advance extends what "ends on" means to a customer. */
  const coveredUntil = current
    ? chainEnd(current, live)
    : null;

  const base = {
    plan: shown?.plan_code ?? null,
    seats: shown?.seats ?? 0,
    startsOn: shown?.starts_on ?? null,
    endsOn: coveredUntil ?? shown?.ends_on ?? null,
    renewalBooked: future.length > 0,
  };

  if (suspended) return { ...base, status: "suspended", daysLeft: 0 };

  if (current) {
    const daysLeft = dayNumber(coveredUntil) - t;
    return {
      ...base,
      status: current.plan_code === "trial" ? "trial" : "active",
      daysLeft,
      expiringSoon: daysLeft <= EXPIRY_WARNING_DAYS,
    };
  }

  if (!last) return { ...base, status: future.length ? "pending" : "locked", daysLeft: 0 };

  const since = t - last._e;
  if (since <= graceDays) return { ...base, status: "grace", daysLeft: 0, graceDaysLeft: graceDays - since };
  if (since <= graceDays + readOnlyDays) {
    return { ...base, status: "readonly", daysLeft: 0, lockInDays: graceDays + readOnlyDays - since };
  }
  return { ...base, status: "locked", daysLeft: 0 };
}

/** Follow back-to-back terms: a renewal starting the day after `s` ends. */
function chainEnd(s, all) {
  let end = s._e;
  for (;;) {
    const next = all.find((x) => x._s === end + 1);
    if (!next) return isoFromDay(end);
    end = next._e;
  }
}

/**
 * May this kind of request go ahead?
 *   auth   — signing in, reading who you are, the workspace banner
 *   read   — loading records
 *   write  — saving anything, sending anything
 *   job    — scheduled automations (follow-ups, reminders, campaigns)
 */
export function allows(status, kind) {
  if (kind === "auth") return true;
  switch (status) {
    case "active": case "trial": case "grace": return true;
    case "readonly": return kind === "read";
    default: return false;   // locked, suspended, pending, unknown
  }
}

/** The sentence a blocked request gets. Written for the customer's staff. */
export function refusal(status) {
  switch (status) {
    case "readonly":
      return "Your CRM subscription has ended, so the CRM is read-only. You can still view and export your records. Ask your admin to renew.";
    case "suspended":
      return "This workspace has been paused. Please contact your CRM provider.";
    case "pending":
      return "Your subscription hasn't started yet.";
    default:
      return "Your CRM subscription has ended. Your data is safe — renew to continue.";
  }
}

/**
 * May one more person be added? `used` counts people who can sign in.
 * Trials are capped at 3 whatever the row says.
 */
export function seatCheck({ seats, used, plan }) {
  const limit = plan === "trial" ? Math.min(seats || 3, 3) : seats;
  return { allowed: used < limit, limit, used, free: Math.max(0, limit - used) };
}

/**
 * The price of a term. 36-month terms take the plan's three-year discount
 * unless an agreed price was typed in. GST is shown separately, never baked in.
 */
export function quote({ pricePerUserMonth, seats, termMonths, threeYearDiscountPct = 0, gstPct = 18 }) {
  const months = Number(termMonths) || 0;
  const discount = months >= 36 ? Number(threeYearDiscountPct) || 0 : 0;
  const unit = round2(Number(pricePerUserMonth) * (1 - discount / 100));
  const amount = round2(unit * Number(seats) * months);
  const gst = round2(amount * gstPct / 100);
  return { unitPrice: unit, amount, gst, total: round2(amount + gst), discountPct: discount };
}

/**
 * Take a coupon off a quote. Percent comes off the term amount; flat comes
 * off once, never below zero. GST is worked out again on what is left.
 */
export function applyCoupon(q, coupon, gstPct = 18) {
  if (!coupon) return { ...q, couponCode: "", couponDiscount: 0, listAmount: q.amount };
  const off = coupon.kind === "percent"
    ? round2(q.amount * Number(coupon.value) / 100)
    : round2(Math.min(Number(coupon.value), q.amount));
  const amount = round2(q.amount - off);
  const gst = round2(amount * gstPct / 100);
  return { ...q, listAmount: q.amount, couponCode: coupon.code, couponDiscount: off, amount, gst, total: round2(amount + gst) };
}

/**
 * Whether a coupon may be used on this sale. Returns a reason when it can't.
 * `uses` is how many subscriptions already carry it.
 */
export function couponProblem(coupon, { plan, termMonths, kind, today, uses = 0 }) {
  if (!coupon) return "That coupon code doesn't exist.";
  if (!coupon.active) return "That coupon has been switched off.";
  const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? "").slice(0, 10));
  if (coupon.valid_from && day(coupon.valid_from) > today) return `That coupon starts on ${day(coupon.valid_from)}.`;
  if (coupon.valid_until && day(coupon.valid_until) < today) return `That coupon expired on ${day(coupon.valid_until)}.`;
  if (coupon.max_uses && uses >= coupon.max_uses) return "That coupon has been used up.";
  if (coupon.plans?.length && !coupon.plans.includes(plan)) return `That coupon isn't for the ${plan} plan.`;
  if (coupon.terms?.length && !coupon.terms.map(Number).includes(Number(termMonths))) {
    return `That coupon is only for ${coupon.terms.map((m) => (m >= 36 ? "3-year" : "1-year")).join(" or ")} terms.`;
  }
  if (coupon.applies_to !== "both" && coupon.applies_to !== kind) {
    return coupon.applies_to === "new" ? "That coupon is for new customers only." : "That coupon is for renewals only.";
  }
  return null;
}

/**
 * What extra seats cost for the rest of the current term — charged for the
 * days remaining, so adding 2 users with 3 months left costs 3 months.
 */
export function proratedSeats({ addSeats, unitPrice, startsOn, endsOn, today, termMonths }) {
  const total = dayNumber(endsOn) - dayNumber(startsOn) + 1;
  const left = Math.max(0, dayNumber(endsOn) - Math.max(dayNumber(today), dayNumber(startsOn)) + 1);
  const full = Number(unitPrice) * Number(addSeats) * Number(termMonths);
  return { amount: round2(full * (left / total)), daysLeft: left, daysInTerm: total };
}

const round2 = (n) => Math.round(n * 100) / 100;
