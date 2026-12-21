import type { ModuleInfo, PlanOffer, WorkspaceInfo } from "./workspace";

/** Whether a plan's module list includes a module (null = everything). */
export const includes = (modules: string[] | null | undefined, key: string): boolean =>
  modules == null || modules.includes(key);

/** Screens the customer's plan does not include, by nav id. */
export function lockedViews(info: WorkspaceInfo | null): Map<string, ModuleInfo> {
  const out = new Map<string, ModuleInfo>();
  if (!info?.catalog) return out;
  for (const m of info.catalog.modules) {
    if (!includes(info.modules, m.key)) for (const v of m.nav) out.set(v, m);
  }
  return out;
}

/** The cheapest plan that includes a module, for "Available on …". */
export function cheapestWith(plans: PlanOffer[], key: string): PlanOffer | null {
  return [...plans].sort((a, b) => a.price - b.price).find((p) => includes(p.modules, key)) ?? null;
}

/** Plans above the current one (more modules, or a higher price). */
export function upgradesFrom(info: WorkspaceInfo): PlanOffer[] {
  const plans = [...(info.plans ?? [])].sort((a, b) => a.price - b.price);
  const current = plans.find((p) => p.code === info.plan);
  const count = (m: string[] | null | undefined) => (m == null ? Infinity : m.length);
  const mine = count(info.modules);
  return plans.filter((p) => p.code !== info.plan && (current ? p.price > current.price : true) && count(p.modules) > mine);
}

/** One-line reasons to want each module — what it earns, not what it is. */
export const PITCH: Record<string, string> = {
  mail: "Every customer email in one place — nothing slips through the cracks.",
  whatsapp: "Send quotes where customers actually reply: WhatsApp opens beat email by miles.",
  followups: "Quotes that chase themselves. Win deals you would have forgotten to follow up.",
  renewals: "Never miss a renewal again — repeat revenue on autopilot.",
  orders: "From 'yes' to delivered without a spreadsheet in sight.",
  purchasing: "Buy right: purchase orders with approvals, tied to the sale.",
  payment_tracker: "Get paid faster with reminders that go out on their own.",
  portal: "Let customers accept quotes online in one click — close in minutes, not days.",
  reports: "See exactly where revenue comes from and who's driving it.",
  price_book: "Protect every rupee of margin — no discount below the floor without approval.",
  campaigns: "Fill the pipeline: send paced outbound campaigns to hundreds of prospects.",
  lead_capture: "Website and IndiaMART leads drop straight in — first to reply wins.",
  assistant: "Ask your CRM anything in plain words, and get quotes drafted for you.",
  incentives: "Motivate the team with clear targets and incentives they can see.",
  multi_company: "Run every business and GSTIN from a single login.",
};
