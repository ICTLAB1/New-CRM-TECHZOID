import { getDb, hasBackend } from "./backend";
import { fnPath, fnToken } from "./functions";
import type { TenantRecord } from "../domain/onboarding/tenant";
import type { OnboardingAnswers } from "../domain/onboarding/tenantFields";

/**
 * The Microsoft tenants recorded against a customer, and what the
 * customer told us before we made them.
 *
 * THE PASSWORD IS NOT HERE, and that is not an omission. `authenticated`
 * has no privilege on the admin_secret column at all (supabase/076), so
 * a select that asked for it would simply fail. It is reached through
 * tenant-secret, which is the thing that writes down who looked.
 */

export interface OnboardingSubmission {
  id: string;
  customerId: string;
  path: "new" | "existing";
  answers: OnboardingAnswers;
  submittedAt: string;
  appliedAt: string | null;
}

const tenantFromRow = (r: Record<string, unknown>): TenantRecord => ({
  id: String(r.id),
  customerId: String(r.customer_id),
  tenantId: String(r.tenant_id ?? ""),
  tenantDomain: String(r.tenant_domain ?? ""),
  adminUser: String(r.admin_user ?? ""),
  orderRef: String(r.order_ref ?? ""),
  notes: String(r.notes ?? ""),
  createdAt: r.created_at ? new Date(String(r.created_at)).getTime() : undefined,
  welcomeSentAt: r.welcome_sent_at ? new Date(String(r.welcome_sent_at)).getTime() : null,
  welcomeSentTo: r.welcome_sent_to ? String(r.welcome_sent_to) : null,
  handedOverAt: r.handed_over_at ? new Date(String(r.handed_over_at)).getTime() : null,
  /* Derived from the timestamp, which IS readable, rather than from the
     ciphertext, which is not. */
  hasPassword: !!r.secret_set_at,
});

const TENANT_COLUMNS =
  "id, customer_id, tenant_id, tenant_domain, admin_user, order_ref, notes, "
  + "secret_set_at, welcome_sent_at, welcome_sent_to, handed_over_at, created_at";

export const tenantsAvailable = (): boolean => hasBackend();

export async function listTenants(customerId: string): Promise<TenantRecord[]> {
  if (!hasBackend() || !customerId) return [];
  const { data, error } = await getDb()
    .from("customer_tenants")
    .select(TENANT_COLUMNS)
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(tenantFromRow);
}

export async function saveTenant(args: {
  id?: string;
  customerId: string;
  tenantId: string;
  tenantDomain: string;
  adminUser: string;
  orderRef?: string;
  notes?: string;
  createdBy: string;
}): Promise<TenantRecord> {
  if (!hasBackend()) throw new Error("Recording a tenant needs the database.");
  const row = {
    customer_id: args.customerId,
    tenant_id: args.tenantId.trim(),
    tenant_domain: args.tenantDomain.trim(),
    admin_user: args.adminUser.trim(),
    order_ref: (args.orderRef ?? "").trim(),
    notes: (args.notes ?? "").trim(),
  };

  const db = getDb();
  const { data, error } = args.id
    ? await db.from("customer_tenants").update(row).eq("id", args.id).select(TENANT_COLUMNS).single()
    : await db.from("customer_tenants").insert({ ...row, created_by: args.createdBy })
      .select(TENANT_COLUMNS).single();

  if (error) throw new Error(error.message);
  return tenantFromRow(data as Record<string, unknown>);
}

export async function markHandedOver(id: string, done: boolean): Promise<void> {
  if (!hasBackend()) return;
  const { error } = await getDb()
    .from("customer_tenants")
    .update({ handed_over_at: done ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteTenant(id: string): Promise<void> {
  if (!hasBackend()) return;
  const { error } = await getDb().from("customer_tenants").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/* ── what the customer sent back ───────────────────────────────────── */

export async function listSubmissions(customerId: string): Promise<OnboardingSubmission[]> {
  if (!hasBackend() || !customerId) return [];
  const { data, error } = await getDb()
    .from("tenant_onboarding")
    .select("id, customer_id, path, answers, submitted_at, applied_at")
    .eq("customer_id", customerId)
    .order("submitted_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    customerId: String(r.customer_id),
    path: r.path === "existing" ? "existing" : "new",
    answers: (r.answers ?? {}) as OnboardingAnswers,
    submittedAt: String(r.submitted_at ?? ""),
    appliedAt: r.applied_at ? String(r.applied_at) : null,
  }));
}

export async function markApplied(id: string, userId: string): Promise<void> {
  if (!hasBackend()) return;
  const { error } = await getDb()
    .from("tenant_onboarding")
    .update({ applied_at: new Date().toISOString(), applied_by: userId })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/* ── the password, through the endpoint that logs the read ─────────── */

async function call<T>(fn: string, input: Record<string, unknown>): Promise<T> {
  const token = await fnToken();
  const resp = await fetch(fnPath(fn), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(input),
  });
  const result = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    /* The server's own sentence. "TENANT_SECRET_KEY is not set on the API"
       is a thing somebody can go and fix; "that didn't work" is not. */
    throw new Error(String((result as { error?: string })?.error ?? "That didn't work."));
  }
  return result as T;
}

export const storePassword = (id: string, password: string) =>
  call<{ ok: true }>("tenant-secret", { action: "store", id, password });

export const clearPassword = (id: string) =>
  call<{ ok: true }>("tenant-secret", { action: "clear", id });

/** Reveal it. Every call is written to tenant_secret_reads, server-side. */
export const revealPassword = (id: string) =>
  call<{ ok: true; password: string | null }>("tenant-secret", { action: "reveal", id });

export interface WelcomePreview {
  ok: true;
  preview: true;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  text: string;
  hasPassword: boolean;
}

/** What the welcome mail will say, rendered by the call that sends it. */
export const previewWelcome = (id: string, input: Record<string, unknown> = {}) =>
  call<WelcomePreview>("tenant-welcome-send", { ...input, id, preview: true });

export const sendWelcome = (id: string, input: Record<string, unknown> = {}) =>
  call<{ ok: true; to: string[]; subject: string }>("tenant-welcome-send", { ...input, id });
