import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SYSTEM_PROMPT, buildPrompt } from "./assistantPrompt.mjs";

const base = {
  personName: "Kuldeep Singh",
  today: "Saturday 27 December 2026",
  customers: [{ id: "cust-1", name: "Al Noor Trading LLC" }],
  documents: [{
    docType: "quote", docId: "q-1", number: "TZ/QT/2627/0311",
    customerId: "cust-1", status: "Sent", date: "2026-12-20",
    total: "5,365.50", currency: "AED",
  }],
  messages: [{
    direction: "in", from: "rajesh@alnoor.ae", subject: "Re: Quotation TZ/QT/2627/0311",
    preview: "Can you redo this for 15 licences instead of 25?",
    receivedAt: "2026-12-26T09:12:00Z", messageId: "AAMk-1", threadId: "T-1",
  }],
};

describe("what the model is shown", () => {
  it("names the person and the day", () => {
    const p = buildPrompt(base);
    expect(p).toContain("Kuldeep Singh");
    expect(p).toContain("Saturday 27 December 2026");
  });

  it("lists the ids a task is allowed to point at", () => {
    const p = buildPrompt(base);
    expect(p).toContain("cust-1 | Al Noor Trading LLC");
    expect(p).toContain("q-1");
    expect(p).toContain("TZ/QT/2627/0311");
  });

  it("carries the message, who it is from and which way it went", () => {
    const p = buildPrompt(base);
    expect(p).toContain("rajesh@alnoor.ae");
    expect(p).toContain("15 licences instead of 25");
    expect(p).toContain("they received");
  });

  it("says so plainly when there is no mail, rather than sending an empty section", () => {
    expect(buildPrompt({ ...base, messages: [] })).toContain("(none)");
  });

  it("keeps one runaway field from swallowing the prompt", () => {
    const p = buildPrompt({
      ...base,
      messages: [{ ...base.messages[0], preview: "x".repeat(50_000) }],
    });
    expect(p.length).toBeLessThan(6000);
  });

  it("flattens the newlines an email body is full of", () => {
    const p = buildPrompt({
      ...base,
      messages: [{ ...base.messages[0], subject: "Re:\n\n  Quotation" }],
    });
    expect(p).toContain("subject: Re: Quotation");
  });
});

/* ────────────────────────────────────────────────────────────────────
   THE ONE THAT MATTERS MOST.

   `line_costs` is a table the database refuses to serve to anyone but an
   Admin, so that a salesperson cannot see what a deal cost the company.
   This prompt is built on a salesperson's behalf and sent to an outside
   API. A cost reaching it would walk around that control completely and
   come back quoted on their own home page.
   ──────────────────────────────────────────────────────────────────── */
describe("what the model is never shown", () => {
  it("has nowhere to put a cost, even if a caller tried", () => {
    const sneaky = {
      ...base,
      documents: [{
        ...base.documents[0],
        // Not on the type. Deliberately forced in, as a careless caller
        // spreading a database row into this shape would do.
        unitCost: "118.00", cost: "4,720.00", margin: "645.50", profit: "645.50",
      }],
    };
    const p = buildPrompt(sneaky);
    for (const leak of ["118.00", "4,720.00", "645.50"]) {
      expect(p, `a cost reached the prompt: ${leak}`).not.toContain(leak);
    }
  });

  it("still sends what the customer pays", () => {
    expect(buildPrompt(base)).toContain("5,365.50");
  });

  /* A source-level guard as well as a behavioural one: the shape itself
     must never grow a cost field, because the test above can only catch
     fields a caller forces in, not one somebody adds on purpose. */
  it("never names a cost field anywhere in the builder", () => {
    /* A source guard as well as a behavioural one: the test above can
       only catch a field a caller forces in, not one somebody adds here
       on purpose. The word appears in the comments explaining why it is
       absent, so this looks for it being READ off a document. */
    const src = readFileSync(new URL("./assistantPrompt.mjs", import.meta.url), "utf8");
    for (const word of ["cost", "margin", "profit", "unitCost", "buying"]) {
      expect(src, `the builder reads d.${word}`).not.toContain(`d.${word}`);
      expect(src, `the builder reads input.${word}`).not.toContain(`input.${word}`);
    }
  });
});

describe("the instructions the model is given", () => {
  it("forbids inventing an id", () => {
    expect(SYSTEM_PROMPT).toMatch(/[Nn]ever invent/);
  });

  it("asks for an instruction, not a question", () => {
    expect(SYSTEM_PROMPT).toMatch(/not a question/i);
  });

  it("makes an empty answer acceptable", () => {
    expect(SYSTEM_PROMPT).toContain('{"tasks":[]}');
  });

  /* Without this a model pads a quiet morning with "keep in touch with
     your customers", and a list of platitudes trains people to ignore it. */
  it("rules out generic advice", () => {
    expect(SYSTEM_PROMPT).toMatch(/generic advice/i);
  });

  it("names every urgency the reader accepts", () => {
    for (const u of ["overdue", "today", "normal", "whenever"]) {
      expect(SYSTEM_PROMPT).toContain(u);
    }
  });
});
