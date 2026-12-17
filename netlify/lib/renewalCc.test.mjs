import { describe, expect, it } from "vitest";
import { ccEmailsFor, customerCcFor, MAX_CC } from "./renewalCc.mjs";

/**
 * This decides who receives a customer-facing email, so the cases that
 * matter most are the ones where an address is NOT copied.
 *
 * Every address here is invented.
 */

const customer = (ccEmails) => ({ data: { company: "Ridgeway Components", ccEmails } });

describe("reading the list", () => {
  it("takes the separators people actually type", () => {
    const expected = ["a@ridgeway.example", "b@ridgeway.example", "c@ridgeway.example"];
    for (const raw of [
      "a@ridgeway.example, b@ridgeway.example, c@ridgeway.example",
      "a@ridgeway.example;b@ridgeway.example;c@ridgeway.example",
      "a@ridgeway.example b@ridgeway.example c@ridgeway.example",
      "a@ridgeway.example\nb@ridgeway.example\nc@ridgeway.example",
      "  a@ridgeway.example ,  b@ridgeway.example;\n c@ridgeway.example  ",
    ]) {
      expect(ccEmailsFor(customer(raw)), raw).toEqual(expected);
    }
  });

  it("accepts a list that was stored as an array", () => {
    /* Not what the form writes, but `data` is jsonb: a record edited by
       hand, or written by a later form, may hold one. Ignoring it would
       quietly drop people the customer expects to be copied. No branch
       handles this — an array stringifies to a comma-separated list. */
    expect(ccEmailsFor(customer(["a@ridgeway.example", "b@ridgeway.example"])))
      .toEqual(["a@ridgeway.example", "b@ridgeway.example"]);
  });

  it("FINDS THE ADDRESS IN A PASTE FROM A MAIL CLIENT", () => {
    /* Nobody retypes an address they can copy, and what copies out of
       Outlook carries the person's name with it. Taking the whole thing as
       one address would match nothing and silently copy nobody. */
    expect(ccEmailsFor(customer("Rahul Sharma <rahul@ridgeway.example>")))
      .toEqual(["rahul@ridgeway.example"]);
    expect(ccEmailsFor(customer(
      "Rahul Sharma <rahul@ridgeway.example>; Priya N <priya@ridgeway.example>",
    ))).toEqual(["rahul@ridgeway.example", "priya@ridgeway.example"]);
  });

  it("strips the angle brackets a paste from a mail client brings", () => {
    expect(ccEmailsFor(customer("<a@ridgeway.example>"))).toEqual(["a@ridgeway.example"]);
  });

  it("keeps the spelling that was typed", () => {
    /* The part before the @ is case-sensitive by the letter of the spec.
       Comparing without case is this function's business; rewriting
       somebody's address is not. */
    expect(ccEmailsFor(customer("R.Sharma@Ridgeway.example")))
      .toEqual(["R.Sharma@Ridgeway.example"]);
  });
});

describe("who is deliberately NOT copied", () => {
  it("DROPS ANYTHING THAT IS NOT AN ADDRESS, rather than passing it on", () => {
    /* A malformed recipient is not a dud that quietly fails: Graph rejects
       the whole message, so one typo in this field would stop the reminder
       reaching the customer at all. */
    expect(ccEmailsFor(customer("not-an-address, 9811122233, @, a@b, good@ridgeway.example")))
      .toEqual(["good@ridgeway.example"]);
  });

  it("NEVER COPIES THE PERSON IT IS ADDRESSED TO", () => {
    /* Two copies in one inbox, and a reply thread showing the same person
       twice. Case-insensitively, because nobody types it the same way. */
    const c = customer("rahul@ridgeway.example, accounts@ridgeway.example");
    expect(ccEmailsFor(c, "rahul@ridgeway.example")).toEqual(["accounts@ridgeway.example"]);
    expect(ccEmailsFor(c, "  RAHUL@Ridgeway.Example  ")).toEqual(["accounts@ridgeway.example"]);
  });

  it("copies nobody twice", () => {
    expect(ccEmailsFor(customer("a@ridgeway.example, A@RIDGEWAY.EXAMPLE, a@ridgeway.example")))
      .toEqual(["a@ridgeway.example"]);
  });

  it("STOPS AT THE CAP, so a pasted address book is not mailed", () => {
    /* The field is free text and the Cc header is visible to the customer.
       A paste of everyone would go out under their own name with nothing
       in between that anybody reviewed. */
    const many = Array.from({ length: MAX_CC + 7 }, (_, i) => `p${i}@ridgeway.example`);
    const got = ccEmailsFor(customer(many.join(", ")));
    expect(got).toHaveLength(MAX_CC);
    expect(got[0]).toBe("p0@ridgeway.example");
  });

  it("is an empty list when there is nothing to copy", () => {
    /* sendMail defaults cc to [], and an empty list has to mean "no Cc
       header", not "a header with nothing in it". */
    for (const raw of [undefined, null, "", "   ", ",,, ;", []]) {
      expect(ccEmailsFor(customer(raw)), JSON.stringify(raw)).toEqual([]);
    }
    expect(ccEmailsFor(undefined)).toEqual([]);
    expect(ccEmailsFor({})).toEqual([]);
    expect(ccEmailsFor({ data: {} })).toEqual([]);
  });

  it("is not thrown by a value that is not text at all", () => {
    for (const raw of [42, true, { a: 1 }, [{ b: 2 }, null]]) {
      expect(() => ccEmailsFor(customer(raw)), JSON.stringify(raw)).not.toThrow();
      expect(ccEmailsFor(customer(raw))).toEqual([]);
    }
  });
});

describe("the standing Cc, fetched for a job that holds only an id", () => {
  const client = (row, { throws = false } = {}) => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (throws) throw new Error("connection reset");
            return { data: row };
          },
        }),
      }),
    }),
  });

  it("copies the customer's own standing list", async () => {
    const admin = client({ data: { ccEmails: "purchase@acme.example, finance@acme.example" } });
    expect(await customerCcFor(admin, "c1", "rajesh@acme.example"))
      .toEqual(["purchase@acme.example", "finance@acme.example"]);
  });

  it("merges the record's own Cc with the customer's, and puts it first", async () => {
    const admin = client({ data: { ccEmails: "purchase@acme.example" } });
    expect(await customerCcFor(admin, "c1", "", ["onthisbill@acme.example"]))
      .toEqual(["onthisbill@acme.example", "purchase@acme.example"]);
  });

  it("never copies the person it is addressed to", async () => {
    const admin = client({ data: { ccEmails: "rajesh@acme.example, purchase@acme.example" } });
    expect(await customerCcFor(admin, "c1", "RAJESH@acme.example"))
      .toEqual(["purchase@acme.example"]);
  });

  it("lists nobody twice when both lists name them", async () => {
    const admin = client({ data: { ccEmails: "purchase@acme.example" } });
    expect(await customerCcFor(admin, "c1", "", ["purchase@acme.example"]))
      .toEqual(["purchase@acme.example"]);
  });

  it("falls back to the record's own Cc for a bill matched to no customer", async () => {
    const admin = client(null);
    expect(await customerCcFor(admin, null, "", ["onthisbill@acme.example"]))
      .toEqual(["onthisbill@acme.example"]);
  });

  it("never lets a customer that cannot be read stop the letter going", async () => {
    /* A shorter Cc list, not a reminder that does not go out: the person
       who owes the money is in the To line either way. */
    const admin = client(null, { throws: true });
    await expect(customerCcFor(admin, "c1", "", ["onthisbill@acme.example"]))
      .resolves.toEqual(["onthisbill@acme.example"]);
  });

  it("refuses to turn the two lists into a mailing list", async () => {
    const many = Array.from({ length: 20 }, (_, i) => `p${i}@acme.example`).join(", ");
    const admin = client({ data: { ccEmails: many } });
    expect(await customerCcFor(admin, "c1", "")).toHaveLength(MAX_CC);
  });
});
