import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { senderNumber } from "../domain/outreach/profileMail";

/**
 * The number printed under a person's name is THEIR number.
 *
 * ── THE FAULT THIS IS FOR ────────────────────────────────────────────
 *
 * REPORTED: "mention mobile numbers of users atleast" — a signature with
 * a name, a company, an email and a website, and nothing to ring.
 *
 * Two separate causes, both worse than a missing field:
 *
 *   · The quotation, proforma and invoice email set the sender's phone to
 *     `company["phone"]` outright. The company's main number printed
 *     under every individual's name as though it were theirs, so a
 *     customer ringing "Abhinav's number" got reception — and where the
 *     company number was blank too, nothing printed at all, which is what
 *     the screenshot showed.
 *
 *   · The share-link email passed no number at all.
 *
 * `senderNumber` already existed for the profile mailshot and already
 * said what the rule is: their own, the company's only as a fallback,
 * blank rather than misleading. Both call sites now use it, so there is
 * one rule rather than three.
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("whose number goes under the name", () => {
  it("prefers the person's own", () => {
    expect(senderNumber("+91 98100 11111", "+91 11 4000 0000"))
      .toEqual({ number: "+91 98100 11111", whose: "mine" });
  });

  it("falls back to the company's, and says that it did", () => {
    expect(senderNumber("", "+91 11 4000 0000"))
      .toEqual({ number: "+91 11 4000 0000", whose: "company" });
  });

  it("is blank rather than wrong when there is neither", () => {
    expect(senderNumber("", "")).toEqual({ number: "", whose: "none" });
  });
});

describe("the emails that print a signature", () => {
  const quotation = read("src/features/quotations/DocumentActions.tsx");
  const shareLink = read("src/features/leads/ShareLinkDialog.tsx");

  it("asks senderNumber on the quotation email rather than taking the company's", () => {
    expect(quotation).toContain("senderNumber(currentUser?.phone, company[\"phone\"]).number");
    /* The line that was wrong. It must not come back. */
    expect(quotation).not.toMatch(/phone:\s*String\(company\["phone"\]/);
  });

  it("gives the share-link email a number at all", () => {
    expect(shareLink).toContain("senderNumber(user.phone");
  });

  /* A type that drops `phone` on the way through is how the value gets
     lost again without anybody editing the line that uses it. */
  it("carries the phone through the types it passes along", () => {
    for (const [name, src] of [["quotation", quotation], ["share link", shareLink]] as const) {
      expect(src, name).toMatch(/phone\?: string/);
    }
    expect(read("src/features/quotations/DocumentEditor.tsx")).toMatch(/phone\?: string/);
  });
});
