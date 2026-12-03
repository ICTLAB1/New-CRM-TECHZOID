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

/** The three scheduled reminders, and 0 for an on-demand send. */
export const RENEWAL_STEPS = [60, 30, 7] as const;
export type RenewalStep = (typeof RENEWAL_STEPS)[number] | 0;

/** What each choice is called on the screen. */
export const STEP_LABELS: ReadonlyArray<[number, string]> = [
  /* FIRST, because it is what somebody who opened this dialog on purpose
     almost always wants: they are sending now, not scheduling. */
  [0, "Send now — no fixed deadline"],
  [60, "The 60-day reminder"],
  [30, "The 30-day reminder"],
  [7, "The 7-day reminder"],
];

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
  /* THE ON-DEMAND WORDING, because somebody who opened this dialog is
     sending now. The three scheduled ones each claim a distance — "in
     about two months", "in a week" — and the moment a person picks is
     rarely one of them, so claiming it would be untrue.

     The parameter stays: the dialog still shows how long is left, and the
     three remain one click away for somebody who wants to send the real
     30-day notice early. */
  void daysLeft;
  return 0;
}

export interface RenewalEmailInput {
  subscriptionId: string;
  step: number;
  /** Extra addresses for this send only. The customer's own list is read
   *  on the server and does not need sending back. */
  cc?: string[];
  /** What a person typed in place of the generated wording. Omitted or
   *  empty means use what the server would have written. */
  subject?: string;
  body?: string;
}

export interface RenewalEmailPreview {
  ok: true;
  preview: true;
  to: string;
  cc: string[];
  subject: string;
  body: string;
}

/**
 * What the reminder will say, without sending it.
 *
 * Rendered by the SAME call that sends, so the text somebody edits is the
 * text that goes out. A preview built another way is a preview of
 * something else, and the difference only shows up in a customer's inbox.
 */
export async function previewRenewalEmail(
  input: Pick<RenewalEmailInput, "subscriptionId" | "step" | "subject" | "body">,
): Promise<RenewalEmailPreview> {
  return post<RenewalEmailPreview>({ ...input, preview: true });
}

export async function sendRenewalEmail(input: RenewalEmailInput): Promise<RenewalEmailResult> {
  return post<RenewalEmailResult>({ ...input });
}

async function post<T>(input: Record<string, unknown>): Promise<T> {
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
  return result as T;
}
