import { describe, expect, it } from "vitest";
import { addressesFor, customerThreads, directionOf } from "./customerThreads.mjs";

/* Fabricated addresses throughout. No real customer's mail, address or name
   belongs in a committed test. */

const inbox = (over = {}) => ({
  id: "m1", conversationId: "c1", subject: "Re: quotation",
  preview: "Can you revise the seat count", receivedAt: "2026-12-20T09:00:00Z",
  from: { address: "buyer@example.com" }, hasAttachments: false, ...over,
});

/** A fake Graph, answering per folder. */
const lister = (byFolder, onCall = () => {}) => async ({ folder, search, top }) => {
  onCall({ folder, search, top });
  return byFolder[folder] ?? { ok: true, messages: [] };
};

describe("which addresses to look for", () => {
  it("takes the customer's own and every contact's", () => {
    const out = addressesFor({ email: "accounts@example.com" }, [
      { email: "buyer@example.com" }, { email: "it@example.com" },
    ]);
    expect(out).toEqual(["accounts@example.com", "buyer@example.com", "it@example.com"]);
  });

  it("reads an address held on the record's data instead", () => {
    expect(addressesFor({ data: { email: "A.Buyer@Example.com" } })).toEqual(["a.buyer@example.com"]);
  });

  it("does not look for the same address twice", () => {
    const out = addressesFor({ email: "one@example.com" }, [{ email: "ONE@example.com" }]);
    expect(out).toEqual(["one@example.com"]);
  });

  /* A dash or "n/a" parked in an email field becomes a mailbox-wide search
     for that text, which matches a great deal of mail belonging to nobody. */
  it("ignores anything that is not an address", () => {
    expect(addressesFor({ email: "-" }, [{ email: "n/a" }, { email: "" }, { email: "nope" }])).toEqual([]);
  });
});

describe("which way a message went", () => {
  it("calls Sent Items outbound and everything else inbound", () => {
    expect(directionOf("sentitems")).toBe("out");
    expect(directionOf("inbox")).toBe("in");
  });

  /* Most of this company's invoices go out through a shared mailbox, so the
     From line on a sent message is frequently not the person who sent it. */
  it("goes by the folder, not by who the message claims to be from", () => {
    expect(directionOf("SentItems")).toBe("out");
  });
});

describe("one customer's correspondence", () => {
  it("asks for nothing at all when there is no address to ask about", async () => {
    let called = false;
    const out = await customerThreads(async () => { called = true; return { ok: true, messages: [] }; }, []);
    expect(called, "a mailbox search with no address searches everything").toBe(false);
    expect(out.messages).toEqual([]);
  });

  it("searches by participant, in both directions", async () => {
    const calls = [];
    await customerThreads(lister({}, (c) => calls.push(c)), ["buyer@example.com"]);
    expect(calls.map((c) => c.folder)).toEqual(["inbox", "sentitems"]);
    expect(calls[0].search).toBe("participants:buyer@example.com");
  });

  it("marks each message by the folder it came from", async () => {
    const out = await customerThreads(lister({
      inbox: { ok: true, messages: [inbox()] },
      sentitems: { ok: true, messages: [inbox({ id: "m2", subject: "Your quotation" })] },
    }), ["buyer@example.com"]);
    expect(out.messages.find((m) => m.id === "m1").direction).toBe("in");
    expect(out.messages.find((m) => m.id === "m2").direction).toBe("out");
  });

  /* A mail addressed to two people at the customer comes back once per
     address searched. It is one mail. */
  it("counts a message to two contacts once", async () => {
    const out = await customerThreads(
      lister({ inbox: { ok: true, messages: [inbox()] } }),
      ["buyer@example.com", "it@example.com"],
    );
    expect(out.messages).toHaveLength(1);
  });

  it("puts the newest first", async () => {
    const out = await customerThreads(lister({
      inbox: { ok: true, messages: [
        inbox({ id: "old", receivedAt: "2026-01-01T00:00:00Z" }),
        inbox({ id: "new", receivedAt: "2026-12-01T00:00:00Z" }),
      ] },
    }), ["buyer@example.com"]);
    expect(out.messages.map((m) => m.id)).toEqual(["new", "old"]);
  });

  /* Half a correspondence that looks whole is worse than one that admits
     the gap, because nobody can tell by looking. */
  it("says so when a folder could not be read", async () => {
    const out = await customerThreads(lister({
      inbox: { ok: true, messages: [inbox()] },
      sentitems: { ok: false, error: "Mailbox not found." },
    }), ["buyer@example.com"]);
    expect(out.partial).toBe("Mailbox not found.");
    expect(out.messages, "what was readable is still returned").toHaveLength(1);
  });

  it("survives a search that throws", async () => {
    const out = await customerThreads(async () => { throw new Error("socket hang up"); }, ["buyer@example.com"]);
    expect(out.ok).toBe(true);
    expect(out.partial).toContain("socket hang up");
  });

  it("reports nothing partial when every folder answered", async () => {
    const out = await customerThreads(lister({ inbox: { ok: true, messages: [inbox()] } }), ["buyer@example.com"]);
    expect(out.partial).toBeUndefined();
  });

  /* The body never leaves the server. A preview is what a timeline shows,
     and shipping whole message bodies to the browser for a list nobody has
     opened is a lot of somebody's private mail in a lot of places. */
  it("carries a preview, never the body", async () => {
    const out = await customerThreads(
      lister({ inbox: { ok: true, messages: [{ ...inbox(), body: { content: "<p>secret</p>" } }] } }),
      ["buyer@example.com"],
    );
    expect(JSON.stringify(out)).not.toContain("secret");
    expect(out.messages[0].preview).toContain("revise");
  });
});
