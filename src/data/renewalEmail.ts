import { fnPath, fnToken } from "./functions";

/**
 * Sending one renewal reminder because somebody pressed a button.
 *
 * The nightly job sends these on its own at 60, 30 and 7 days. This is the
 * other case: the renewal is 34 days out and the conversation is happening
 * now, or the first one went to an address that bounced.
 *
 * THE WORDING IS NOT CHOSEN HERE. The server renders it, with the same
 * function the job uses, so a reminder sent by hand is the one the customer
 * would have received anyway. All this sends is which subscription and
 * which of the three reminders to use — which is why `step` is not a free
 * number: the wording IS the step.
 */

/** The reminders that have wording written for them. */
export const RENEWAL_STEPS = [60, 30, 7] as const;
export type RenewalStep = (typeof RENEWAL_STEPS)[number];

export class RenewalEmailError extends Error {}

export interface RenewalEmailResult {
  ok: true;
  /** The address it went to, so the screen can say so rather than guess. */
  to: string;
  /** Everyone copied, after the server merged the customer's list with
   *  anything added for this send and dropped what it would not accept. */
  cc: string[];
  step: number;
}

/**
 * The step whose wording fits a subscription this far out.
 *
 * The nearest one that has not passed, so a renewal 34 days away offers the
 * 30-day reminder and not the 60-day one that is already behind it. Past
 * the last step — or with no date at all — it offers the most urgent,
 * because a renewal inside a week is what somebody chasing it by hand is
 * almost always looking at.
 */
export function suggestedStep(daysLeft: number | null | undefined): RenewalStep {
  const left = Number(daysLeft);
  if (!Number.isFinite(left)) return 7;
  return RENEWAL_STEPS.find((s) => s <= left) ?? 7;
}

export async function sendRenewalEmail(input: {
  subscriptionId: string;
  step: number;
  /** Extra addresses for this send only. The customer's own list is read
   *  on the server and does not need sending back. */
  cc?: string[];
}): Promise<RenewalEmailResult> {
  const token = await fnToken();
  const resp = await fetch(fnPath("renewal-email-send"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(input),
  });

  const result = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    /* The server's sentence, when it wrote one for a person — "that
       customer has no email address on file" is the whole point of the
       refusal, and "could not send" in its place turns a thing somebody can
       fix into a glitch. */
    throw new RenewalEmailError(
      String((result as { error?: string })?.error ?? "That reminder could not be sent."),
    );
  }
  return result as RenewalEmailResult;
}
