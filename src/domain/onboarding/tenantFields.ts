/**
 * WHAT A CUSTOMER IS ASKED FOR BEFORE A MICROSOFT TENANT CAN BE CREATED,
 * and — against every group — why they are being asked.
 *
 * ── WHY THE REASONS ARE PART OF THE DEFINITION ───────────────────────
 *
 * This form goes to somebody who does not work here, is not expecting it,
 * and is being asked for a tax registration number and a director's name
 * by a link in an email. A form that asks for all that and explains none
 * of it gets abandoned, or filled in with whatever will make it go away —
 * and a wrong GSTIN is not a blank field, it is an incorrect tax invoice
 * that somebody has to unwind later.
 *
 * So the reason sits beside the field in the same object. Not in the
 * component, where a redesign loses it, and not in a document nobody
 * opens: if a field is asked for, the sentence saying why is asked for
 * with it, and adding a field without one is a change you have to make on
 * purpose.
 *
 * ── THESE ARE MICROSOFT'S REQUIREMENTS, NOT OURS ─────────────────────
 *
 * Every field here is one Microsoft asks for when a tenant is created
 * under a CSP agreement, which is why the reasons name Microsoft rather
 * than this company. We are the ones typing it in; we are not the ones
 * who decided a tenant needs a registered address.
 */

export type FieldKind = "text" | "email" | "tel" | "url" | "select" | "textarea";

export interface OnboardingField {
  /** The key the answer is stored under. */
  name: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  /** A short note under the field: format, or an example. */
  hint?: string;
  placeholder?: string;
  /** For "select". */
  options?: readonly string[];
  /** Pre-filled from the customer record where we already know it, so the
   *  customer is correcting rather than typing from nothing. */
  from?: "company" | "contact" | "email" | "phone" | "gstin" | "address"
    | "city" | "state" | "country" | "pincode" | "website";
}

export interface OnboardingGroup {
  id: string;
  title: string;
  /** THE REASON. One or two plain sentences, addressed to the customer,
   *  saying what this group is used for and what goes wrong without it. */
  why: string;
  fields: readonly OnboardingField[];
}

/**
 * Incorporation types as Microsoft's partner onboarding offers them.
 * "Other" is last and is not a cop-out: a society, a trust and a
 * government body all land there, and forcing one of the first six is how
 * a form gets a wrong answer rather than no answer.
 */
export const INCORPORATION_TYPES = [
  "Private Limited Company",
  "Public Limited Company",
  "Limited Liability Partnership (LLP)",
  "Partnership Firm",
  "Sole Proprietorship",
  "Trust / Society / NGO",
  "Government / PSU",
  "Other",
] as const;

export const COMPANY_GROUP: OnboardingGroup = {
  id: "company",
  title: "Your company",
  why:
    "Microsoft creates the tenant in your company's registered name, and the "
    + "person named here becomes its first global administrator — the account "
    + "that can add users and assign the licences you have ordered. Microsoft "
    + "sends the sign-in details to the business email address below, so it "
    + "needs to be a working mailbox belonging to someone at your company.",
  fields: [
    {
      name: "companyName", label: "Company name", kind: "text", required: true, from: "company",
      hint: "As it appears on your incorporation certificate or GST registration.",
    },
    {
      name: "incorporationType", label: "Incorporation type", kind: "select", required: false,
      options: INCORPORATION_TYPES,
    },
    { name: "firstName", label: "First name", kind: "text", required: true },
    { name: "lastName", label: "Last name", kind: "text", required: true },
    {
      name: "businessEmail", label: "Business email", kind: "email", required: true, from: "email",
      hint: "Microsoft sends the administrator sign-in details here. A personal "
        + "Gmail or Yahoo address will not do.",
      placeholder: "name@yourcompany.com",
    },
    { name: "companyWebsite", label: "Company website", kind: "url", required: false, from: "website" },
  ],
};

export const ADDRESS_GROUP: OnboardingGroup = {
  id: "address",
  title: "Registered address",
  why:
    "This has to be the address your company is registered at, not a branch "
    + "or a site office. Microsoft bills the subscription to it, and your GST "
    + "number decides how the subscription is taxed — if the number and the "
    + "address do not match your GST registration, the tax invoice comes out "
    + "wrong and has to be cancelled and raised again.",
  fields: [
    {
      name: "gstin", label: "GST / Tax ID", kind: "text", required: true, from: "gstin",
      hint: "Your 15-character GSTIN. If you are not registered for GST, write "
        + "\"Not registered\" and we will come back to you.",
    },
    { name: "address1", label: "Address line 1", kind: "text", required: true, from: "address" },
    { name: "address2", label: "Address line 2", kind: "text", required: false },
    { name: "city", label: "City", kind: "text", required: true, from: "city" },
    { name: "state", label: "State / Region", kind: "select", required: true, from: "state" },
    { name: "country", label: "Country", kind: "select", required: true, from: "country" },
    {
      name: "pincode", label: "PIN / ZIP code", kind: "text", required: true, from: "pincode",
    },
    {
      name: "contactPhone", label: "Contact number", kind: "tel", required: true, from: "phone",
      hint: "A landline or mobile we can reach during working hours.",
    },
    {
      name: "mobilePhone", label: "Mobile number", kind: "tel", required: true,
      hint: "MICROSOFT SENDS A VERIFICATION CODE TO THIS NUMBER while the tenant "
        + "is being created, and the tenant cannot be finished without it. Please "
        + "give a mobile that will be answered on the day.",
    },
  ],
};

/**
 * WHY WE ASK FOR MORE THAN ONE DOMAIN NAME, which is the question this
 * part of the form has to answer before anybody will fill it in.
 *
 * Every Microsoft 365 tenant is created with a permanent identity of the
 * form <name>.onmicrosoft.com. Two things about it drive this copy, and
 * both were checked rather than remembered:
 *
 *   · The name is claimed worldwide, first come first served. Short,
 *     obvious names are long gone, so a single choice very often fails.
 *
 *   · It cannot be removed afterwards. Microsoft's own support article
 *     covers the case of the Remove link being unavailable: the initial
 *     domain created for a tenant cannot be deleted by an administrator.
 *     A custom domain can be added and made the default for email, but
 *     the original stays — and the SharePoint address is built from it.
 *
 * Both together are the argument for asking three times: if the first is
 * taken, we use the second THAT DAY rather than writing back and losing
 * two days on an order, and because nobody can change it later it is
 * worth thirty seconds of the customer's thought now.
 */
export const DOMAIN_GROUP: OnboardingGroup = {
  id: "domain",
  title: "Your Microsoft domain name",
  why:
    "Every Microsoft 365 tenant gets a permanent address of the form "
    + "yourname.onmicrosoft.com. It is used for sign-in names and for your "
    + "SharePoint address, and once the tenant is created it CANNOT BE RENAMED "
    + "OR REMOVED — you can add your own domain later and use that for email, "
    + "but this one stays for the life of the tenant. These names are claimed "
    + "worldwide on a first-come-first-served basis, so please give us three "
    + "in order of preference: if your first choice has been taken by another "
    + "organisation somewhere in the world, we will use your second the same "
    + "day rather than coming back to you and delaying your order.",
  fields: [
    { name: "domain1", label: "First choice", kind: "text", required: true },
    { name: "domain2", label: "Second choice", kind: "text", required: true },
    { name: "domain3", label: "Third choice", kind: "text", required: false },
  ],
};

/**
 * The customer may already have a tenant, and most of the form is then
 * beside the point.
 *
 * Asking a company that has run Microsoft 365 for six years to choose a
 * new .onmicrosoft.com name is how you end up creating a SECOND tenant
 * for them, which is a genuinely expensive mistake: licences bought
 * against the wrong tenant cannot simply be moved, and their users are in
 * the first one. So the first question the form asks is which case this
 * is, and the rest follows from the answer.
 */
export const EXISTING_GROUP: OnboardingGroup = {
  id: "existing",
  title: "Your existing Microsoft tenant",
  why:
    "We will add the licences you have ordered to the tenant you already "
    + "have, so that they appear alongside your existing users. Please give "
    + "us the domain you sign in with. Your Directory (tenant) ID helps us be "
    + "certain we have the right one — in the Microsoft 365 admin centre it "
    + "is on the home page under your organisation's name, or in the Entra "
    + "admin centre under Overview.",
  fields: [
    {
      name: "existingDomain", label: "Domain you sign in with", kind: "text", required: true,
      placeholder: "yourcompany.onmicrosoft.com",
      hint: "Either your own domain or the yourname.onmicrosoft.com one.",
    },
    {
      name: "existingTenantId", label: "Directory (tenant) ID", kind: "text", required: false,
      hint: "A long identifier like 72f988bf-86f1-41af-91ab-2d7cd011db47. Leave "
        + "it blank if you cannot find it.",
      placeholder: "00000000-0000-0000-0000-000000000000",
    },
  ],
};

/** Both paths share the company and address groups; only the last differs. */
export const GROUPS_FOR_NEW_TENANT: readonly OnboardingGroup[] = [
  COMPANY_GROUP, ADDRESS_GROUP, DOMAIN_GROUP,
];
export const GROUPS_FOR_EXISTING_TENANT: readonly OnboardingGroup[] = [
  COMPANY_GROUP, ADDRESS_GROUP, EXISTING_GROUP,
];

export function groupsFor(hasTenant: boolean): readonly OnboardingGroup[] {
  return hasTenant ? GROUPS_FOR_EXISTING_TENANT : GROUPS_FOR_NEW_TENANT;
}

/** Every field name either path can produce, for validating a submission. */
export const ALL_FIELD_NAMES: readonly string[] = [
  ...new Set(
    [...GROUPS_FOR_NEW_TENANT, ...GROUPS_FOR_EXISTING_TENANT]
      .flatMap((g) => g.fields.map((f) => f.name)),
  ),
];

/** The answers, as the form collects them. */
export type OnboardingAnswers = Record<string, string> & { hasTenant?: string };

/**
 * What is still missing, by field label.
 *
 * Returned as labels rather than names because the only thing it is used
 * for is telling a person what to go and fill in.
 */
export function missingFields(
  answers: OnboardingAnswers,
  hasTenant: boolean,
): string[] {
  const out: string[] = [];
  for (const group of groupsFor(hasTenant)) {
    for (const field of group.fields) {
      if (!field.required) continue;
      if (!String(answers[field.name] ?? "").trim()) out.push(field.label);
    }
  }
  return out;
}
