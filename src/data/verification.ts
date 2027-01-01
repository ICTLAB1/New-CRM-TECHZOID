import { hasBackend } from "./backend";
import { parseGstinResponse, type GstinVerification } from "../domain/verification/gstin";
import { parsePanResponse, type PanVerification } from "../domain/verification/pan";
import { fnPath, fnToken } from "./functions";

/**
 * Checking a GSTIN or a PAN against the government register.
 *
 * The provider's key is a secret and stays on the server: the browser calls
 * our own Netlify function, which holds the credentials and asks Sandbox.
 * See netlify/functions/verify-tax-id.mjs. Nothing about the provider is
 * visible from here, which is also what makes changing provider a one-file
 * job on the server rather than a change to this screen.
 */

export type VerifyOutcome<T> =
  | { state: "ok"; result: T }
  /** The register answered, and its answer was not a registration — no such
   *  number, or one it would not accept. Not the same as a failure, and the
   *  UI says so differently. */
  | { state: "not-found"; message: string }
  /** We could not ask: not configured, no session, offline, provider down. */
  | { state: "unavailable"; message: string };

/** Whether the feature can be offered at all. The preview has no server. */
export const verificationAvailable = (): boolean => hasBackend();

/** The failure arm never carries a result, so it is spelled without one —
 *  which lets every caller read `outcome.message` without a cast. */
type AskFailure = Exclude<VerifyOutcome<never>, { state: "ok" }>;

async function ask(body: Record<string, unknown>): Promise<{ ok: true; payload: Record<string, unknown> } | { ok: false; outcome: AskFailure }> {
  if (!hasBackend()) {
    return { ok: false, outcome: { state: "unavailable", message: "Verification needs a signed-in workspace." } };
  }

  let token: string | undefined;
  try {
    token = (await fnToken()) ?? undefined;
  } catch { /* handled below, same as no session */ }
  if (!token) {
    return { ok: false, outcome: { state: "unavailable", message: "Your session has ended. Sign in again." } };
  }

  let resp: Response;
  try {
    resp = await fetch(fnPath("verify-tax-id"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, outcome: { state: "unavailable", message: "Couldn't reach the server. Check your connection." } };
  }

  const payload = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    const message = typeof payload["error"] === "string" ? (payload["error"] as string) : "That check didn't work.";
    /* 400 from our function means the register gave a real answer about the
       number; 429, 502 and the rest mean we could not ask properly. Telling
       a salesperson their customer's GSTIN is bad when in fact the service
       was down is the mistake worth avoiding. */
    return { ok: false, outcome: { state: resp.status === 400 ? "not-found" : "unavailable", message } };
  }
  return { ok: true, payload };
}

export async function verifyGstin(gstin: string): Promise<VerifyOutcome<GstinVerification>> {
  const answer = await ask({ kind: "gstin", value: gstin });
  if (!answer.ok) return answer.outcome;
  const parsed = parseGstinResponse(answer.payload["result"]);
  if (!parsed) {
    return { state: "unavailable", message: "The register answered, but not in a way this CRM could read. An admin can check the function log." };
  }
  return { state: "ok", result: parsed };
}

export async function verifyPan(args: {
  pan: string;
  name?: string;
  /** Ticked by the person raising the check. Never defaulted. */
  consent: boolean;
  reason?: string;
}): Promise<VerifyOutcome<PanVerification>> {
  const answer = await ask({ kind: "pan", value: args.pan, name: args.name ?? "", consent: args.consent, reason: args.reason ?? "" });
  if (!answer.ok) return answer.outcome;
  const parsed = parsePanResponse(answer.payload["result"]);
  if (!parsed) {
    return { state: "unavailable", message: "The register answered, but not in a way this CRM could read. An admin can check the function log." };
  }
  return { state: "ok", result: parsed };
}

/** Prove the credentials work. Spends no verification. */
export async function testVerificationConnection(): Promise<{ ok: boolean; message: string }> {
  const answer = await ask({ kind: "test" });
  if (!answer.ok) return { ok: false, message: answer.outcome.message };
  return { ok: true, message: "Connected. Sandbox issued a token." };
}

/** Which integrations are switched on, as booleans. Never any part of a
 *  key — see netlify/functions/integration-status.mjs. */
export interface IntegrationStatus {
  /* The two that decide whether WhatsApp works. Every message goes
     through the Sender relay now; `whatsappDocLinks` is whether a
     message carrying a PDF can be sent at all. */
  whatsappRelay: boolean;
  whatsappDocLinks: boolean;
  /* The old transports, switched off behind the relay. Still reported
     while they are still in the tree. */
  whatsappDirect: boolean;
  whatsappTemplates: boolean;
  verification: boolean;
  email: boolean;
}

/** Null when it cannot be asked — the preview, or a session that has ended.
 *  A panel showing nothing is better than one claiming "not connected"
 *  because it could not reach the server to find out. */
export async function integrationStatus(): Promise<IntegrationStatus | null> {
  if (!hasBackend()) return null;
  try {
    const token = await fnToken();
    if (!token) return null;
    const resp = await fetch(fnPath("integration-status"), {
      headers: { Authorization: "Bearer " + token },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as IntegrationStatus;
  } catch {
    return null;
  }
}

/* ── follow-up diagnosis ───────────────────────────────────────────────
   An automatic follow-up passes six gates and every one of them fails
   silently, a day after the action that caused it. This asks the server
   which gate is closed rather than leaving people to guess. Privileged
   only — it reads every owner's queue. */

export interface FollowUpDiagnosis {
  configured: {
    interaktKey: boolean;
    templateNames: { nudge: string; check: string; final: string };
    templatesNamed: boolean;
    mailer: boolean;
  };
  queue: {
    total: number; scheduled: number; dueNow: number; nextDueOn: string | null;
    sent: number; failed: number; cancelled: number;
    onWhatsApp: number; onEmail: number;
    whatsappScheduled: number; whatsappSent: number; whatsappDelivered: number;
    neverSentAnything: boolean; lastSentAt: string | null;
  };
  recentFailures: { docNumber: string; channel: string; templateName: string; error: string }[];
}

async function followUpAdmin<T>(body: Record<string, unknown>): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  if (!hasBackend()) return { ok: false, message: "This preview has no server to ask." };
  try {
    const token = await fnToken();
    if (!token) return { ok: false, message: "Your session has ended. Sign in again." };
    const resp = await fetch(fnPath("followups-admin"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { ok: false, message: typeof payload.error === "string" ? payload.error : "That didn't work." };
    }
    return { ok: true, data: payload as T };
  } catch {
    return { ok: false, message: "Couldn't reach the server. Check your connection." };
  }
}

export const diagnoseFollowUps = () => followUpAdmin<FollowUpDiagnosis>({ action: "status" });

/** Send everything due right now, rather than waiting for 09:30 tomorrow to
 *  find out whether it works. Runs the same code the schedule runs. */
export const runFollowUpsNow = () =>
  followUpAdmin<{ ran: boolean; tally: Record<string, number> | null; note: string | null }>({ action: "run" });

/**
 * The same run, but sweeping up what FAILED as well.
 *
 * A failed row is never picked up again on the schedule, and for the
 * ordinary case that is right: a refused address fails the same way every
 * morning, and a chaser that retries itself daily into a dead mailbox is
 * worse than one that stops.
 *
 * After an outage it is wrong. Those rows were not bad, the transport was
 * down, and nothing would ever have sent them — fourteen were lost that
 * way the day a provider key died. So this exists as something a person
 * presses once, after fixing the cause. Nothing automatic calls it.
 */
export const retryFailedFollowUps = () =>
  followUpAdmin<{ ran: boolean; tally: Record<string, number> | null; note: string | null }>({ action: "retry" });

/* ── proving WhatsApp actually works ────────────────────────────────── */

export interface WhatsAppCheck {
  ok: boolean;
  /** Meta's message id, when it went. The status webhook updates the row
   *  this id is on, so it is also how a send is matched to its delivery. */
  wamid?: string;
  template?: string;
  /** Which step failed: "link" is the PDF, "send" is WhatsApp itself. */
  stage?: string;
  error?: string;
}

/** Send one real message to your own number.
 *
 *  A REAL SEND, not a simulation — see the note in
 *  netlify/functions/whatsapp-test-send.mjs. A test that stubs the thing
 *  it is testing proves nothing, and every interesting failure here
 *  (wrong key, blocked host, unapproved template, no PDF link) only
 *  happens against the real Sender. */
export async function sendWhatsAppCheck(
  check: "plain" | "document",
  phone: string,
  name: string,
): Promise<WhatsAppCheck> {
  if (!hasBackend()) return { ok: false, error: "Not connected to the server." };
  try {
    const token = await fnToken();
    if (!token) return { ok: false, error: "Your session has ended. Sign in again." };
    const resp = await fetch(fnPath("whatsapp-test-send"), {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ check, phone, name, declaredConsent: true }),
    });
    const data = await resp.json().catch(() => ({}));
    /* The endpoint answers 200 with ok:false when WhatsApp refused — that
       is an answer and its words are what the screen needs to show. A
       non-200 is the request itself having gone wrong. */
    if (!resp.ok) return { ok: false, error: String(data?.error ?? `The server answered ${resp.status}.`) };
    return data as WhatsAppCheck;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "The check could not be run." };
  }
}
