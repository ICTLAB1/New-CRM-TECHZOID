/**
 * What each ZoidFlow plan includes.
 *
 * The CRM is split into a CORE every plan gets, and MODULES a plan switches
 * on. A plan's `modules` (control DB, plans.modules) lists the module keys it
 * includes; null means "everything" (the free trial, and any plan saved
 * before modules existed).
 *
 * The same catalogue drives three things, so they cannot drift:
 *   - the server refuses a module's endpoints and skips its scheduled jobs
 *     for a customer whose plan does not include it (tenantApp.mjs);
 *   - the CRM hides the module's screens and shows an "upgrade" note
 *     (src/saas/modules.ts mirrors the nav ids);
 *   - the console's Plans page shows the tick-boxes and descriptions.
 */

/** Included in every plan. Listed for the Plans page; nothing is gated. */
export const CORE = [
  { label: "Customers & contacts", description: "One record per customer company with contacts, GSTIN, addresses, notes and full history." },
  { label: "Sales pipeline", description: "Deals by stage on a board, with value, owner and expected close date." },
  { label: "Quotations & proformas", description: "Branded quotation and proforma PDFs with GST worked out, sent by email straight from the CRM." },
  { label: "Tax invoices & receivables", description: "GST tax invoices, payments received and what each customer still owes." },
  { label: "Tasks & activity", description: "Follow-up tasks with due dates, and a timeline of everything done on a customer." },
  { label: "Product catalog", description: "Your products and services with prices, HSN/SAC and GST rates, picked straight into quotations." },
  { label: "Team & roles", description: "Add your users as Admin, Manager or Sales; each sees what their role allows." },
  { label: "Email from your own mailbox", description: "Connect Microsoft 365, Gmail, Zoho or any email so documents go out from your address." },
  { label: "Document scan", description: "Scan the code on a printed quotation or invoice with a phone to open its record." },
  { label: "Help & support tickets", description: "Raise a ticket from inside the CRM and follow the reply there." },
];

export const MODULES = [
  {
    key: "mail", label: "Mail inbox",
    description: "Read and answer customer emails inside the CRM, filed against the right customer.",
    nav: ["mail"], functions: ["mail-inbox"],
  },
  {
    key: "whatsapp", label: "WhatsApp Business",
    description: "WhatsApp inbox, send quotations and invoices on WhatsApp, delivery ticks, and scheduled WhatsApp reminders.",
    nav: ["whatsapp"],
    functions: ["whatsapp-notify", "whatsapp-profile-send", "whatsapp-reminders-run", "whatsapp-send", "whatsapp-status", "whatsapp-tax-invoice", "whatsapp-webhook"],
  },
  {
    key: "followups", label: "Automatic follow-ups",
    description: "Chaser emails sent automatically on quotations that haven't been answered, on a schedule you set.",
    nav: [], functions: ["followups-admin", "followups-run"],
  },
  {
    key: "renewals", label: "Subscriptions & renewals",
    description: "Track AMCs, licences and subscriptions, with renewal reminders emailed to customers before they expire.",
    nav: ["subscriptions", "renewals"], functions: ["renewal-email-send", "renewal-reminders-run"],
  },
  {
    key: "orders", label: "Sales orders & dispatch",
    description: "Turn an accepted quotation into a sales order and track dispatch and delivery.",
    nav: ["orders", "dispatch"], functions: [],
  },
  {
    key: "purchasing", label: "Purchase orders",
    description: "Raise purchase orders to vendors, with approval before they go out.",
    nav: ["purchase-orders"], functions: ["po-approval-notify"],
  },
  {
    key: "payment_tracker", label: "Payment Tracker",
    description: "Track bills on credit with automatic payment reminders and thank-you messages when paid.",
    nav: ["payment-tracker"], functions: ["payment-invoice-read", "payment-reminders-run", "payment-reminders-send", "payment-thanks-send"],
  },
  {
    key: "portal", label: "Customer portal",
    description: "Send customers a secure link to view, accept or query a quotation and download their documents.",
    nav: [], functions: ["portal", "portal-document", "portal-link", "portal-onboarding", "portal-respond"],
  },
  {
    key: "reports", label: "Reports",
    description: "Sales, pipeline, collections and team performance reports.",
    nav: ["reports"], functions: [],
  },
  {
    key: "price_book", label: "Price book & approvals",
    description: "Cost and minimum selling prices per product, margin rules, and manager approval for discounts below the floor.",
    nav: ["price-book", "discount-approvals"], functions: ["price-list-upload"],
  },
  {
    key: "campaigns", label: "Prospecting & campaigns",
    description: "Import prospect lists and run paced outbound email campaigns with sequences, unsubscribe handling and replies.",
    nav: ["prospects", "campaigns"], functions: ["outreach-launch", "outreach-run", "outreach-test-send", "outreach-unsubscribe", "domain-health"],
  },
  {
    key: "lead_capture", label: "Lead capture & integrations",
    description: "Website enquiry forms, IndiaMART leads pulled in automatically, and webhooks to connect other software.",
    nav: [], functions: ["submit-lead", "public-lead-info", "indiamart-pull", "indiamart-push", "website-pull", "website-quotes-push", "webhook-receive", "webhook-deliver-background", "bot-lookup"],
  },
  {
    key: "assistant", label: "AI assistant",
    description: "Ask questions about your data in plain words and have quotation drafts written for you.",
    nav: ["assistant"], functions: ["ai-proxy", "quote-draft"],
  },
  {
    key: "incentives", label: "Sales incentives",
    description: "Targets and incentive calculations for each salesperson.",
    nav: ["incentives"], functions: [],
  },
  {
    key: "multi_company", label: "Multiple companies",
    description: "Run more than one business or GSTIN from one CRM, each with its own documents and numbering.",
    nav: ["companies"], functions: [],
  },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);

const BY_FUNCTION = new Map(MODULES.flatMap((m) => m.functions.map((f) => [f, m.key])));

/** The module an endpoint or scheduled job belongs to, or null for core. */
export const moduleForRoute = (name) => BY_FUNCTION.get(String(name ?? "").split("/")[0]) ?? null;

/** Whether a customer's plan includes a module. `modules` null = all. */
export function planIncludes(modules, key) {
  if (!key) return true;
  if (modules == null) return true;
  return modules.includes(key);
}

export const moduleLabel = (key) => MODULES.find((m) => m.key === key)?.label ?? key;

/**
 * A customer's modules after the console's per-customer changes:
 * `add` switches a module on beyond the plan, `remove` switches one off.
 * Returns null (= everything) only when nothing is removed from an
 * everything-plan.
 */
export function effectiveModules(planModules, overrides = {}) {
  const add = Array.isArray(overrides?.add) ? overrides.add.filter((k) => MODULE_KEYS.includes(k)) : [];
  const remove = Array.isArray(overrides?.remove) ? overrides.remove.filter((k) => MODULE_KEYS.includes(k)) : [];
  if (planModules == null && !remove.length) return null;
  const base = planModules == null ? [...MODULE_KEYS] : [...planModules];
  return [...new Set([...base, ...add])].filter((k) => !remove.includes(k));
}
