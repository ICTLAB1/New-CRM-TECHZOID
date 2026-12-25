import { describe, expect, it } from "vitest";
import {
  TEMPLATES, buildParams, checkSend, currencyFits, pickByCurrency, waPhone,
} from "./whatsappTemplates.mjs";

/**
 * The currency decides which template, and the table decides everything else.
 *
 * WHY THIS FILE IS SEPARATE. The rupee templates have "₹" or "INR"
 * written into the wording Meta approved. Sending a dirham figure
 * through one does not look slightly wrong -- it states the wrong
 * amount of the wrong money, over our name, to somebody being asked to
 * pay it. Nothing here is a formatting preference.
 */
const PAIRS = [
  ["payment_due_reminder", "payment_due_reminder_fx"],
  ["payment_overdue_reminder", "payment_overdue_reminder_fx"],
  ["proforma_advance_reminder", "proforma_advance_reminder_fx"],
];

describe("choosing between a rupee template and its foreign half", () => {
  it("sends the rupee one for an INR document", () => {
    for (const [inr, fx] of PAIRS) {
      expect(pickByCurrency(inr, "INR")).toBe(inr);
      /* Asked for the foreign one with a rupee document, it comes back
         to the rupee half rather than refusing: the caller asked for
         the message, not for one particular half of it. */
      expect(pickByCurrency(fx, "INR")).toBe(inr);
    }
  });

  it("sends the foreign one for a dollar or dirham document", () => {
    for (const [inr, fx] of PAIRS) {
      for (const code of ["USD", "AED"]) {
        expect(pickByCurrency(inr, code), `${inr} in ${code}`).toBe(fx);
        expect(pickByCurrency(fx, code)).toBe(fx);
      }
    }
  });

  it("treats a missing currency as rupees, which is what the column defaults to", () => {
    for (const [inr] of PAIRS) {
      expect(pickByCurrency(inr, "")).toBe(inr);
      expect(pickByCurrency(inr, null)).toBe(inr);
      expect(pickByCurrency(inr, undefined)).toBe(inr);
    }
    expect(pickByCurrency("payment_due_reminder", " inr ")).toBe("payment_due_reminder");
  });

  it("leaves a template with no foreign half exactly as it is", () => {
    for (const name of ["quotation_sent", "order_confirmed", "renewal_reminder",
                        "tax_invoice_notification"]) {
      for (const code of ["INR", "USD", "AED", ""]) {
        expect(pickByCurrency(name, code), `${name} in ${code}`).toBe(name);
      }
    }
  });

  /* NEVER BOTH FOR ONE DOCUMENT. One call, one answer, and the two
     halves can never both come back for the same currency. */
  it("answers with exactly one of the pair for any one document", () => {
    for (const [inr, fx] of PAIRS) {
      for (const code of ["INR", "USD", "AED"]) {
        const chosen = pickByCurrency(inr, code);
        expect([inr, fx]).toContain(chosen);
        expect(pickByCurrency(fx, code)).toBe(chosen);
      }
    }
  });
});

describe("a rupee template and a foreign document", () => {
  it("refuses, and says so in the words the screen shows", () => {
    for (const [inr] of PAIRS) {
      for (const code of ["USD", "AED"]) {
        const out = currencyFits(inr, code);
        expect(out.ok, `${inr} accepted ${code}`).toBe(false);
        expect(out.why).toBe("This template is for rupee documents only");
      }
    }
    /* The rupee tax invoice is the same: INR only, by its wording. */
    expect(currencyFits("tax_invoice_notification", "USD").ok).toBe(false);
  });

  it("lets a currency-carrying template serve all three", () => {
    for (const name of ["invoice_sent", "receipt_voucher_sent",
                        "payment_due_reminder_fx", "proforma_advance_reminder_fx"]) {
      for (const code of ["INR", "USD", "AED"]) {
        expect(currencyFits(name, code).ok, `${name} refused ${code}`).toBe(true);
      }
    }
  });

  it("says nothing about a template that carries no money at all", () => {
    for (const name of ["order_confirmed", "renewal_reminder", "customer_review_request"]) {
      for (const code of ["USD", "AED", "INR"]) {
        expect(currencyFits(name, code).ok).toBe(true);
      }
    }
  });
});

describe("what must be true before anything is sent", () => {
  const fill = (name) => TEMPLATES[name].params.map((_, i) => `v${i + 1}`);

  it("refuses too few values, and says how many it wanted", () => {
    const out = checkSend("order_confirmed", ["a", "b"], {});
    expect(out.ok).toBe(false);
    expect(out.why).toContain("3");
    expect(out.why).toContain("2");
  });

  it("refuses too many", () => {
    expect(checkSend("order_confirmed", ["a", "b", "c", "d"], {}).ok).toBe(false);
  });

  it("refuses an empty blank, because Meta does", () => {
    for (const blank of ["", "   ", null, undefined]) {
      const values = fill("order_confirmed");
      values[1] = blank;
      const out = checkSend("order_confirmed", values, {});
      expect(out.ok, `accepted ${JSON.stringify(blank)}`).toBe(false);
      expect(out.why).toContain("empty");
    }
  });

  it("refuses a value that runs onto a second line", () => {
    for (const bad of ["two\nlines", "a\ttab", "carriage\rreturn"]) {
      const values = fill("order_delivered");
      values[2] = bad;
      expect(checkSend("order_delivered", values, {}).ok, `accepted ${JSON.stringify(bad)}`)
        .toBe(false);
    }
  });

  /* A template created at Meta WITH a header cannot be sent without the
     file, and there is no text-only twin left to fall back to. */
  it("says PDF missing for a template that carries its document", () => {
    for (const name of ["quotation_sent", "proforma_sent", "company_profile",
                        "receipt_voucher_sent", "tax_invoice_notification"]) {
      const out = checkSend(name, fill(name), { currency: "INR" });
      expect(out.ok, `${name} sent without its PDF`).toBe(false);
      expect(out.why).toBe("PDF missing");
    }
  });

  it("is satisfied once the document is there", () => {
    const out = checkSend("proforma_sent", fill("proforma_sent"),
      { document: { id: "m1", filename: "PI.pdf" }, currency: "INR" });
    expect(out.ok).toBe(true);
  });

  it("blocks a dollar document on a rupee-only template", () => {
    const out = checkSend("payment_due_reminder", fill("payment_due_reminder"),
      { currency: "USD" });
    expect(out.ok).toBe(false);
    expect(out.why).toBe("This template is for rupee documents only");
  });

  it("names a template it has never heard of rather than sending blind", () => {
    expect(checkSend("not_a_template", [], {}).ok).toBe(false);
  });
});

describe("the amounts, as each template wants them", () => {
  const amountOf = (name, facts) => {
    const i = TEMPLATES[name].params.findIndex((p) => p.key === "amount");
    return buildParams(name, facts).values[i];
  };

  it("groups a rupee amount the Indian way, with no code in front", () => {
    expect(amountOf("payment_due_reminder", { amount: 118000 })).toBe("1,18,000");
    expect(amountOf("payment_received", { amount: 100000 })).toBe("1,00,000");
  });

  it("puts the code in front on the templates whose wording has none", () => {
    expect(amountOf("invoice_sent", { amount: "USD 1,250.00" })).toBe("USD 1,250.00");
    expect(amountOf("payment_due_reminder_fx", { amount: "AED 4,500.00" })).toBe("AED 4,500.00");
  });

  it("refuses a bare number on a template that needs the code", () => {
    for (const name of ["payment_due_reminder_fx", "payment_overdue_reminder_fx",
                        "proforma_advance_reminder_fx", "invoice_sent"]) {
      expect(buildParams(name, { amount: 4500 }).missing, `${name}`).toContain("amount");
      expect(buildParams(name, { amount: "4,500.00" }).missing, `${name}`).toContain("amount");
    }
  });
});

describe("a phone number, as Meta wants it", () => {
  it("puts the country code on a ten-digit Indian number", () => {
    expect(waPhone("99204 21359")).toBe("919920421359");
    expect(waPhone("+91 99204 21359")).toBe("919920421359");
    expect(waPhone("099204-21359")).toBe("919920421359");
  });

  it("leaves an international number alone beyond the punctuation", () => {
    expect(waPhone("+971 50 123 4567")).toBe("971501234567");
    expect(waPhone("971501234567")).toBe("971501234567");
  });

  it("never returns a plus or a space", () => {
    for (const raw of ["+91 99204 21359", "(971) 50-123-4567", " 9920421359 "]) {
      expect(waPhone(raw)).toMatch(/^[0-9]+$/);
    }
  });
});
