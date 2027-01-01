/**
 * What a customer may see of their own subscriptions and tenants.
 *
 * AN ALLOWLIST, like portalView.mjs and portalTickets.mjs, and for the
 * same reason: the rows these are built from carry things the customer
 * must never be shown, and a `select *` that drifts into the portal is
 * the kind of leak nobody notices until it has already happened.
 *
 * WHAT IS DELIBERATELY WITHHELD:
 *
 *   sell_price / cost     What we charge and what we pay. The margin on
 *                         their own renewal is not theirs to read, and
 *                         it is the single most damaging field here.
 *   owner_id              Which of our people owns the account.
 *   notes                 Internal notes. Written as internal notes.
 *   renewal_stage         Our pipeline's view of whether they will renew.
 *   admin_user / password The tenant's global admin and its sealed
 *                         password. The password never leaves the API at
 *                         all; the admin sign-in name is withheld here
 *                         because a portal is a weaker place to read it
 *                         from than the admin centre itself.
 *
 * What IS shown is what a customer already knows or is entitled to: what
 * they bought, how many seats, when it ends, and which tenant it is in.
 */

const text = (v) => (v === null || v === undefined ? "" : String(v));
const seats = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/** One subscription, as the customer's portal shows it. */
export function publicSubscription(row) {
  const d = row?.data ?? {};
  return {
    id: text(row?.id),
    product: [text(d.vendor).trim(), text(d.product).trim()].filter(Boolean).join(" "),
    plan: text(d.type).trim() || text(d.billing).trim(),
    licences: seats(d.seats),
    status: text(d.status).trim() || "Active",
    renewsOn: text(d.expiryDate).trim(),
    startedOn: text(d.startDate).trim(),
  };
}

/** One Microsoft tenant, as the customer's portal shows it. */
export function publicTenant(row) {
  return {
    id: text(row?.id),
    tenantId: text(row?.tenant_id),
    primaryDomain: text(row?.tenant_domain),
    orderRef: text(row?.order_ref),
    /* NO "VERIFIED" FLAG. The design shows a green Verified chip beside
       the tenant, but nothing in this database records that a tenant's
       domains were ever verified with Microsoft — customer_tenants has
       created, welcome-sent and handed-over timestamps and no more.
       Sending verified:false would be a claim we cannot support, and
       sending verified:true would be a claim that is simply untrue. The
       field is absent, and the portal shows no chip, until something
       actually checks. */
  };
}

/**
 * Which subscriptions are coming up for renewal.
 *
 * Ninety days, matching the design's "Renewals Due (Next 90 Days)".
 * Counted from a date passed in rather than read from the clock here, so
 * the same list can be tested without waiting for the calendar.
 *
 * Something that has ALREADY expired is included. A portal that silently
 * drops a lapsed subscription is the portal of a customer who finds out
 * from an outage, and "it was not in the list" is not a defence.
 */
export function dueForRenewal(subscriptions, todayIso, days = 90) {
  if (!todayIso) return [];
  const end = new Date(todayIso);
  if (Number.isNaN(end.getTime())) return [];
  end.setDate(end.getDate() + days);
  const endIso = end.toISOString().slice(0, 10);

  return subscriptions
    .filter((s) => {
      if (!s.renewsOn) return false;
      const status = s.status.toLowerCase();
      /* A subscription already recorded as cancelled or lost is not a
         renewal due; it is a decision already taken. */
      if (status.includes("cancel") || status.includes("lost")) return false;
      return s.renewsOn <= endIso;
    })
    .sort((a, b) => a.renewsOn.localeCompare(b.renewsOn));
}

/** Total seats across everything still running. */
export function licenceTotal(subscriptions) {
  return subscriptions.reduce((sum, s) => {
    const status = s.status.toLowerCase();
    if (status.includes("cancel") || status.includes("lost") || status.includes("expired")) {
      return sum;
    }
    return sum + (s.licences ?? 0);
  }, 0);
}
