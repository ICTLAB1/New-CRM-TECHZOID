import { moneyList } from "../currency/format";
import type { Tally } from "./accountSummary";

/**
 * The words and tones the account panel puts on its figures.
 *
 * LIFTED OUT OF THE COMPONENT so that the panel's chrome and anything
 * else showing the same account agree on what a stage is called and what
 * a tally reads as. They were private to one component; the moment a
 * second screen showed the same customer, a private copy was a second
 * answer waiting to disagree.
 */

const STAGE_TONE: Record<string, "good" | "warn" | "bad" | "neutral" | "info"> = {
  customer: "good", won: "good",
  negotiation: "info", quoted: "info",
  lead: "neutral", contacted: "neutral", qualified: "neutral",
  lost: "bad",
};

/** "Active customer", "Lead", "Lost" — what a person would say, not a key. */
export function stageLabel(stage: string | undefined): string {
  const s = String(stage ?? "").trim();
  if (!s) return "Open";
  if (s.toLowerCase() === "customer") return "Active customer";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * What colour that stage carries.
 *
 * Neutral for anything unrecognised, rather than a default that reads as
 * good: a stage this build does not know is not a reason to tell
 * somebody the account is healthy.
 */
export function stageTone(stage: string | undefined): "good" | "warn" | "bad" | "neutral" | "info" {
  return STAGE_TONE[String(stage ?? "").trim().toLowerCase()] ?? "neutral";
}

/**
 * A figure, or the honest reason there isn't one.
 *
 * NOT ADDED UP ACROSS CURRENCIES. The count stays true; the sum does
 * not, and printing one anyway is how a wrong figure reaches a meeting.
 */
export function tallyValue(t: Tally): string {
  if (t.count === 0) return "—";
  if (t.mixedCurrency) return "more than one currency";
  return moneyList(t.value, t.currency);
}
