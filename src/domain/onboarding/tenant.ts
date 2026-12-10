/**
 * THE MICROSOFT TENANT WE CREATED FOR A CUSTOMER, and the mail that hands
 * it over.
 *
 * ── THE CREDENTIAL, AND WHAT WAS DECIDED ABOUT IT ────────────────────
 *
 * The record holds the first global administrator's password. That is the
 * keys to the customer's whole Microsoft estate, and holding it in a CRM
 * was put to the owner with the alternatives spelled out: deliver it and
 * purge, hold it until the customer signs in, or keep it. KEEPING IT WAS
 * CHOSEN, deliberately and with the risk stated, and so was sending it in
 * the body of the welcome email. This file implements that choice; it
 * does not relitigate it.
 *
 * What the choice does NOT excuse, and what is therefore enforced here
 * and in the endpoint that writes it:
 *
 *   · The password is never stored as the database can read it. It is
 *     sealed in the API with a key that lives in the environment, so a
 *     copy of the database is not a copy of the credentials. If the key
 *     is missing the write FAILS — a password written in the clear
 *     because a secret was not configured is the one outcome nobody
 *     would have chosen.
 *
 *   · Reading one back is an event: it is recorded against the record,
 *     with who and when. Nobody has to notice an export to notice this.
 *
 *   · It is masked until somebody asks for it. A credential on screen
 *     behind nothing at all is a credential in every screen-share and
 *     every shoulder.
 *
 * ── AND WHY THE MAIL SAYS WHAT IT SAYS ───────────────────────────────
 *
 * The first thing it asks the customer to do is sign in and change the
 * password. That is not boilerplate: it is the only step that ends the
 * window in which this CRM's copy is live.
 */

/** Where a Microsoft 365 administrator signs in for the first time. */
export const MS_PORTAL_URL = "https://portal.office.com";
export const MS_ADMIN_URL = "https://admin.microsoft.com";

/** A Microsoft directory (tenant) ID is a GUID. */
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const looksLikeTenantId = (value: string): boolean =>
  GUID_RE.test(String(value ?? "").trim());

/**
 * What the agent records once the tenant exists.
 *
 * `password` is absent on everything the browser is handed by default —
 * see the panel, which asks for it separately and says that it did.
 */
export interface TenantRecord {
  id: string;
  customerId: string;
  /** The directory (tenant) GUID. */
  tenantId: string;
  /** The permanent yourname.onmicrosoft.com address. */
  tenantDomain: string;
  /** The first global administrator's sign-in name. */
  adminUser: string;
  /** Which order this tenant was created for, when it was for one. */
  orderRef?: string;
  notes?: string;
  createdBy?: string;
  createdAt?: number;
  /** When the welcome mail went out, and to whom. */
  welcomeSentAt?: number | null;
  welcomeSentTo?: string | null;
  /** Set once somebody confirms the customer has changed the password.
   *  Until then the panel says this CRM is holding a live credential. */
  handedOverAt?: number | null;
  /** Never carries the password. True when one is held. */
  hasPassword?: boolean;
}

export interface TenantProblem {
  field: string;
  message: string;
}

/**
 * What is wrong with what the agent has typed.
 *
 * The tenant ID is checked against the GUID shape because a mistyped one
 * is worse than a blank one: it looks recorded, and it is found to be
 * wrong months later by somebody trying to raise a support case.
 */
export function tenantProblems(record: {
  tenantId?: string; tenantDomain?: string; adminUser?: string;
}): TenantProblem[] {
  const out: TenantProblem[] = [];
  const id = String(record.tenantId ?? "").trim();
  const domain = String(record.tenantDomain ?? "").trim();
  const user = String(record.adminUser ?? "").trim();

  if (!id) out.push({ field: "tenantId", message: "The directory (tenant) ID is needed." });
  else if (!looksLikeTenantId(id)) {
    out.push({
      field: "tenantId",
      message: "That is not a tenant ID. It is a GUID — 36 characters, like "
        + "72f988bf-86f1-41af-91ab-2d7cd011db47 — and is on the Microsoft 365 "
        + "admin centre home page.",
    });
  }

  if (!domain) out.push({ field: "tenantDomain", message: "The tenant's domain is needed." });
  if (!user) out.push({ field: "adminUser", message: "The administrator's sign-in name is needed." });
  else if (!user.includes("@")) {
    out.push({ field: "adminUser", message: "That should be a full sign-in name, with the @ and the domain." });
  }
  return out;
}

export interface WelcomeMailArgs {
  /** Who it is addressed to. */
  contactName: string;
  companyName: string;
  tenant: Pick<TenantRecord, "tenantId" | "tenantDomain" | "adminUser" | "orderRef">;
  /** The initial password, in the mail body. See the note at the top of
   *  this file: this was asked for, with the alternative offered. */
  password: string;
  /** What they bought, as a line each — "Microsoft 365 Business Standard
   *  × 25". Printed so the mail confirms the order as well as the tenant. */
  licences?: readonly string[];
  /** Who signs it off, for the closing line. */
  senderName?: string;
  supportEmail?: string;
  supportPhone?: string;
}

export interface WelcomeMailParts {
  subject: string;
  hero: { eyebrow: string; headline: string; line: string };
  body: string;
  highlights: { heading: string; points: Array<{ title: string; line: string }> };
  callToAction: { heading: string; lines: string[]; label: string; href: string };
}

/**
 * The welcome mail, as parts the shared template assembles.
 *
 * WRITTEN AS PARTS AND NOT AS HTML because there is already one email
 * design in this codebase — letterhead, hero band, highlight block,
 * action button, partner strip, footer — and a second one written by hand
 * for this message would be the thing that drifts the moment the
 * letterhead changes. See domain/integrations/emailTemplate.ts.
 */
export function welcomeMail(args: WelcomeMailArgs): WelcomeMailParts {
  const { contactName, companyName, tenant, password, licences = [] } = args;
  const first = String(contactName ?? "").trim().split(/\s+/)[0] || "there";

  const ordered = licences.length
    ? `\n\nWhat is on the tenant:\n${licences.map((l) => `  •  ${l}`).join("\n")}`
    : "";

  const body = [
    `Dear ${first},`,
    "",
    `Your Microsoft 365 tenant for ${companyName} has been created and the `
    + "licences on your order have been assigned to it. Everything you need to "
    + "sign in for the first time is below.",
    "",
    "PLEASE SIGN IN AND CHANGE THE PASSWORD BEFORE YOU DO ANYTHING ELSE. The "
    + "password below is a temporary one that we set while creating the tenant, "
    + "and it should not stay in use — the account it belongs to is a global "
    + "administrator and can do anything on your tenant.",
    "",
    "Once you are in, you can add your own users, assign them licences, and "
    + "add your own domain name so that email arrives at yourcompany.com rather "
    + "than the Microsoft address below. We are glad to walk you through any of "
    + "that — just reply to this message." + ordered,
  ].join("\n");

  const points = [
    { title: "Sign in at", line: MS_PORTAL_URL },
    { title: "Administrator", line: tenant.adminUser },
    { title: "Temporary password", line: password },
    { title: "Your Microsoft domain", line: tenant.tenantDomain },
    { title: "Directory (tenant) ID", line: tenant.tenantId },
  ];
  if (tenant.orderRef) points.push({ title: "Against order", line: tenant.orderRef });

  return {
    subject: `Your Microsoft 365 tenant is ready — ${companyName}`,
    hero: {
      eyebrow: "Microsoft 365",
      headline: "Your tenant is ready",
      line: "Sign in, change the password, and you are live.",
    },
    body,
    highlights: { heading: "Your sign-in details", points },
    callToAction: {
      heading: "First sign-in",
      lines: [
        "Sign in with the administrator name and temporary password above.",
        "Microsoft will ask you to set a new password — please do it now rather than later.",
        "The admin centre, where you add users and assign licences, is at "
        + `${MS_ADMIN_URL}.`,
      ],
      label: "Sign in to Microsoft 365",
      href: MS_PORTAL_URL,
    },
  };
}
