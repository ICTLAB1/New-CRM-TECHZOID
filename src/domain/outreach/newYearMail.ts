/**
 * The New Year greeting mailshot.
 *
 * WHAT THIS IS FOR. Once a year the whole customer list gets a greeting
 * rather than a document — no quotation, no profile, nothing to action.
 * It goes out through the same mailer as the company profile, from the
 * agent's own mailbox, six at a time, with the same per-recipient
 * preview; only the words and the artwork differ. So this file holds the
 * words and the artwork, and nothing about sending.
 *
 * WHY THE WORDS REPEAT THE FLYER. The artwork says all of this already,
 * in gold lettering over fireworks — and Outlook blocks images until the
 * reader asks, which is its default. A greeting email that is nothing but
 * one picture arrives, to a great many customers, as an empty rectangle
 * and a signature. It is also the exact shape a spam filter is trained on,
 * and these emails have a junk-folder history worth not repeating. So the
 * greeting is written out underneath as ordinary text, carrying the whole
 * message on its own.
 */

import { bannerUrlFor, NEW_YEAR_2027 } from "../greetings/festive";
import type { EmailContent } from "../integrations/emailTemplate";

/**
 * NO YEAR IN THE SUBJECT BY ACCIDENT. "{{sender_company}}" resolves to
 * the registered name of whichever arm is sending, so the Emirates
 * customers see the F.Z.E and the Indian customers see the Private
 * Limited, from one line.
 */
export const NEW_YEAR_SUBJECT = "Happy New Year 2027 from {{sender_company}}";

export const NEW_YEAR_BODY = [
  "Wishing you and your team a very happy and successful new year.",
  /* THE THANK-YOU IS THE POINT OF THE MAIL. A greeting that only greets
     is a card; naming the year behind us is what makes it worth the
     customer's attention. */
  "Thank you for your continued trust and support through the past year. "
  + "It has been a pleasure working with you, and we look forward to helping "
  + "you achieve bigger goals in 2027 and beyond.",
  /* NOTHING IS ASKED FOR. No renewal nudge, no "do get in touch about your
     requirements" — a new-year wish with a sales line stapled to it is a
     sales mail wearing a greeting, and it reads as one. */
  "Warm wishes for the year ahead.",
].join("\n\n");

/**
 * The greeting block for the top of the message, artwork and all.
 *
 * `origin` is the host the CRM is open on, because an email leaves the
 * building and a relative path in it resolves against nothing. A
 * developer's localhost falls back to the production site rather than
 * mailing a customer a picture on a machine they cannot reach — see
 * bannerUrlFor.
 */
export function newYearGreeting(origin?: string | null): NonNullable<EmailContent["greeting"]> {
  const src = bannerUrlFor(NEW_YEAR_2027, origin);
  return {
    headline: NEW_YEAR_2027.headline,
    line: NEW_YEAR_2027.line,
    banner: src && NEW_YEAR_2027.banner
      ? {
          src,
          width: NEW_YEAR_2027.banner.width,
          height: NEW_YEAR_2027.banner.height,
          alt: NEW_YEAR_2027.banner.alt,
        }
      : null,
  };
}

/**
 * The two things the mailer can send, so the screen offers a choice
 * rather than hard-coding one and hiding the other.
 *
 * `attaches` is what decides whether the company profile PDF rides along.
 * A greeting attaches nothing: a customer who gets a new-year wish with a
 * 1.2 MB brochure bolted to it has been sent a brochure.
 */
export type MailshotId = "profile" | "new-year";

export interface Mailshot {
  id: MailshotId;
  /** On the picker. */
  label: string;
  /** Under it, saying what the customer actually receives. */
  hint: string;
  attaches: boolean;
}

export const MAILSHOTS: readonly Mailshot[] = [
  {
    id: "profile",
    label: "Company profile",
    hint: "An introduction with the profile PDF attached.",
    attaches: true,
  },
  {
    id: "new-year",
    label: "New Year greeting",
    hint: "The 2027 flyer and a thank-you. Nothing attached, nothing asked for.",
    attaches: false,
  },
];
