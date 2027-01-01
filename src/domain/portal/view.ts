import { isOpen, inProgressCount } from "../support/ticket";

/**
 * Turning what the portal endpoint sends into what the dashboard draws.
 *
 * ONE PLACE, TESTED. The dashboard is a drawing component and does no
 * arithmetic; the endpoint sends rows. Something has to decide that six
 * subscriptions means "Active Subscriptions: 6", and if that lived in
 * the component it would be untested arithmetic rendered straight to a
 * customer.
 *
 * NOTHING IS INVENTED HERE EITHER. The design shows "↑ 2 new this
 * quarter" under the subscription count and "↑ +15 this month" under the
 * licences. Nothing in the portal payload records when a subscription
 * was added or a seat count changed, so those lines are NOT produced.
 * An invented trend is worse than no trend: the customer cannot tell it
 * is invented, and will repeat it.
 */

export interface ViewSubscription {
  id: string;
  product: string;
  plan: string;
  licences: number | null;
  status: string;
  renewsOn: string;
  startedOn: string;
}

export interface ViewTenant {
  id: string;
  tenantId: string;
  primaryDomain: string;
  orderRef: string;
}

export interface ViewTicket {
  id: string;
  reference: string;
  subject: string;
  status: string;
  createdAt: string;
}

export interface ViewDocument {
  id: string;
  kind: string;
  number: string;
  date: string;
  total?: string;
  status?: string;
}

export interface PortalPayload {
  subscriptions?: ViewSubscription[];
  tenants?: ViewTenant[];
  renewals?: ViewSubscription[];
  licences?: number;
  tickets?: ViewTicket[];
  documents?: ViewDocument[];
}

export interface StatFigure {
  /** Already formatted. An em dash when there is nothing behind it. */
  value: string;
  /** The line under it, or "" for none. NEVER an invented trend. */
  note: string;
  tone: "good" | "warn" | "info" | "flat";
}

export interface DashboardView {
  activeSubscriptions: StatFigure;
  totalLicences: StatFigure;
  renewalsDue: StatFigure;
  openTickets: StatFigure;
  subscriptions: ViewSubscription[];
  tenant: ViewTenant | null;
  renewals: ViewSubscription[];
  tickets: ViewTicket[];
  invoices: ViewDocument[];
}

const DASH = "—";

const DEAD = ["cancel", "lost", "expired"];
const isLive = (s: ViewSubscription) =>
  !DEAD.some((w) => s.status.toLowerCase().includes(w));

/**
 * Four figures, and what each one is allowed to say underneath.
 *
 * `absent` distinguishes "none" from "we were not told". A portal whose
 * subscription list failed to load and shows 0 is telling the customer
 * they have no subscriptions, which is a different and much worse
 * statement than saying nothing.
 */
export function dashboardView(payload: PortalPayload): DashboardView {
  const subscriptions = payload.subscriptions ?? [];
  const live = subscriptions.filter(isLive);
  const renewals = payload.renewals ?? [];
  const tickets = payload.tickets ?? [];
  const tenants = payload.tenants ?? [];

  const openTickets = tickets.filter(isOpen).length;
  const working = inProgressCount(tickets);

  return {
    activeSubscriptions: {
      value: payload.subscriptions === undefined ? DASH : String(live.length),
      /* No "2 new this quarter". Nothing records when one was added. */
      note: "",
      tone: "info",
    },
    totalLicences: {
      value: payload.licences === undefined ? DASH : String(payload.licences),
      /* No "+15 this month". Nothing records a seat-count change. */
      note: "",
      tone: "info",
    },
    renewalsDue: {
      value: payload.renewals === undefined ? DASH : String(renewals.length),
      note: renewals.length > 0 ? "Action required" : "Nothing due",
      tone: renewals.length > 0 ? "warn" : "good",
    },
    openTickets: {
      value: payload.tickets === undefined ? DASH : String(openTickets),
      note: working > 0
        ? `${working} in progress`
        : openTickets > 0 ? "Waiting on us" : "",
      tone: openTickets > 0 ? "warn" : "good",
    },
    subscriptions: live,
    /* The design shows one tenant card. Most customers have one; a
       holding company may have several, and showing the first silently
       would hide the others. The count is carried so the card can say
       so rather than pretend. */
    tenant: tenants[0] ?? null,
    renewals,
    tickets,
    invoices: (payload.documents ?? []).filter((d) => d.kind === "invoice"),
  };
}

/** How many tenants there are, for the card that can only show one. */
export function tenantCount(payload: PortalPayload): number {
  return (payload.tenants ?? []).length;
}
