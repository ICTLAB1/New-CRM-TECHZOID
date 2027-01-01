import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./whatsappMeta.mjs", async (orig) => {
  const real = await orig();
  return {
    ...real,
    metaAccount: () => ({ token: "t", wabaId: "w", phoneNumberId: "p" }),
    uploadDocument: vi.fn(async () => ({ ok: true, id: "media-123" })),
    sendTemplate: vi.fn(async () => ({ ok: true, id: "wamid.1", to: "919810012345" })),
  };
});
/* THE PDF IS PARKED NOW, NOT UPLOADED. The relay's document header is a
   link, so the bytes go to wa_documents and Meta is pointed at
   /api/wa-doc?t=<token> — see waDocStore.mjs. */
vi.mock("./waDocStore.mjs", () => ({
  parkDocument: vi.fn(async () => ({
    ok: true,
    link: "https://crm.ttpldelhi.com/api/wa-doc?t=tok",
    filename: "parked.pdf",
  })),
}));
vi.mock("./whatsappTemplates.mjs", async (orig) => {
  const real = await orig();
  return { ...real, approvedTemplates: vi.fn(async () => ({ ok: true, templates: {} })) };
});

const { uploadDocument, sendTemplate } = await import("./whatsappMeta.mjs");
const { parkDocument } = await import("./waDocStore.mjs");
const { pdfFrom, sendMessage, previewMessage } = await import("./whatsappSender.mjs");

/* ── a stand-in database ────────────────────────────────────────────── */
const DB = { quotes: [], proformas: [], payment_bills: [], customers: [], settings: [], whatsapp_messages: [] };
function makeClient() {
  const from = (table) => {
    const eqs = []; const neqs = [];
    const q = {
      select() { return q; },
      eq(c, v) { eqs.push([c, v]); return q; },
      neq(c, v) { neqs.push([c, v]); return q; },
      gte() { return q; }, order() { return q; }, limit() { return q; },
      _rows() {
        return (DB[table] ?? [])
          .filter((r) => eqs.every(([c, v]) => r[c] === v))
          .filter((r) => neqs.every(([c, v]) => r[c] !== v));
      },
      maybeSingle() { return Promise.resolve({ data: q._rows()[0] ?? null, error: null }); },
      insert(row) {
        const saved = { id: "row-" + (DB[table].length + 1), created_at: new Date().toISOString(), ...row };
        DB[table].push(saved);
        return { select: () => ({ maybeSingle: async () => ({ data: saved, error: null }) }) };
      },
      update(patch) {
        return { eq: async (c, v) => { for (const r of DB[table]) if (r[c] === v) Object.assign(r, patch); return {}; } };
      },
      then(res) { return Promise.resolve({ data: q._rows(), error: null }).then(res); },
    };
    return q;
  };
  return { from };
}

const PDF = { base64: Buffer.from("%PDF-1.4 a quotation").toString("base64") };
const ARGS = {
  companyId: "c1", template: "quotation_sent", recordType: "quote",
  recordId: "q1", customerId: "cu1", manual: true,
};
const FULL_QUOTE = {
  id: "q1", company_id: "c1", customer_id: "cu1",
  data: { number: "TZ/26-27/0311", validUntil: "2026-11-30", items: [{ desc: "AutoCAD", qty: 3 }] },
};

const FULL_PROFORMA = {
  id: "p1", company_id: "c1", customer_id: "cu1",
  data: { number: "TZ/PI/26-27/0134", date: "2026-11-12", validUntil: "2026-11-30", items: [{ desc: "AutoCAD", qty: 3 }] },
};

beforeEach(() => {
  DB.quotes = [{ ...FULL_QUOTE }];
  DB.proformas = [{ ...FULL_PROFORMA }];
  DB.payment_bills = [{
    id: "b1", company_id: "c1", customer_id: "cu1", invoice_no: "TZ/INV/0042",
    customer_name: "Acme", amount: 118000, amount_paid: 118000, due_date: "2026-11-10",
  }];
  DB.customers = [{ id: "cu1", company_id: "c1", data: { contact: "Rahul Verma", phone: "+91 98100 12345", whatsappOptIn: true } }];
  DB.settings = [{ company_id: "c1", data: {} }];
  DB.whatsapp_messages = [];
  uploadDocument.mockClear();
  uploadDocument.mockResolvedValue({ ok: true, id: "media-123" });
  parkDocument.mockClear();
  parkDocument.mockResolvedValue({
    ok: true,
    link: "https://crm.ttpldelhi.com/api/wa-doc?t=tok",
    filename: "parked.pdf",
  });
  sendTemplate.mockClear();
  sendTemplate.mockResolvedValue({ ok: true, id: "wamid.1", to: "919810012345" });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const send = (over = {}) => sendMessage(makeClient(), { ...ARGS, ...over });
const names = () => sendTemplate.mock.calls.map((c) => c[0].templateName);

/* The error Meta gives for a template it does not have, or is still reviewing. */
const notFound = { ok: false, code: 132001, error: "Template name does not exist in the translation" };

describe("the new _v2 template names", () => {
  it("are what every message is sent as", async () => {
    await send({ template: "payment_received", recordType: "bill", recordId: "b1" });
    expect(names()).toEqual(["payment_received_v2"]);
  });

  it("carry exactly the blanks the old ones did, in the same order", async () => {
    await send({ template: "payment_overdue_reminder", recordType: "bill", recordId: "b1", extra: { today: "2026-11-15" } });
    const sent = sendTemplate.mock.calls[0][0];
    expect(sent.templateName).toBe("payment_overdue_reminder_v2");
    expect(sent.values).toEqual(["Rahul Verma", "TZ/INV/0042", "1,18,000", "10 Nov 2026", "5"]);
  });

  it("write the CRM's own name to the log, not Meta's", async () => {
    await send({ template: "payment_received", recordType: "bill", recordId: "b1" });
    const row = DB.whatsapp_messages[0];
    expect(row.template).toBe("payment_received");
    expect(row.meta_template).toBe("payment_received_v2");
  });
});

/* THE FALLBACK IS GONE, DELIBERATELY, and these tests hold it gone.
   The _v2 wording is what Meta has approved. The name without the
   suffix is either withdrawn or still holds the older wording, whose
   blanks no longer match what this table sends -- so a retry under it
   put the right values into the wrong sentence and reported success.
   A refusal is visible on a screen; a message filled from superseded
   wording reaches the customer and nobody ever learns. */
describe("when Meta does not recognise the name", () => {
  it("tries the approved name once and stops", async () => {
    sendTemplate.mockResolvedValue(notFound);
    const out = await send({ template: "payment_received", recordType: "bill", recordId: "b1" });

    expect(out.ok).toBe(false);
    expect(names()).toEqual(["payment_received_v2"]);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("writes the failure down rather than reporting a send", async () => {
    sendTemplate.mockResolvedValue(notFound);
    await send({ template: "payment_received", recordType: "bill", recordId: "b1" });
    expect(DB.whatsapp_messages[0].status).toBe("failed");
  });

  it("never tries a second name for an error that is not a missing template", async () => {
    sendTemplate.mockResolvedValue({ ok: false, code: 131026, error: "Not a WhatsApp user" });
    await send({ template: "payment_received", recordType: "bill", recordId: "b1" });
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
});

describe("the quotation, which carries the PDF", () => {
  it("parks it and sends quotation_sent_v2 with a document header", async () => {
    const out = await send({ pdf: pdfFrom(PDF) });
    expect(out.ok).toBe(true);
    /* PARKED, NOT UPLOADED TO META. The relay's header is a link. */
    expect(parkDocument.mock.calls[0][1].filename).toBe("Quotation_TZ-26-27-0311.pdf");
    expect(uploadDocument).not.toHaveBeenCalled();
    const sent = sendTemplate.mock.calls[0][0];
    expect(sent.templateName).toBe("quotation_sent_v2");
    expect(sent.document).toEqual({
      link: "https://crm.ttpldelhi.com/api/wa-doc?t=tok",
      filename: "Quotation_TZ-26-27-0311.pdf",
    });
  });

  it("records the attachment in the history", async () => {
    await send({ pdf: pdfFrom(PDF) });
    const row = DB.whatsapp_messages[0];
    expect(row.document_name).toBe("Quotation_TZ-26-27-0311.pdf");
    expect(row.meta_template).toBe("quotation_sent_v2");
  });

  it("does not quietly send a different template when Meta refuses this one", async () => {
    sendTemplate.mockResolvedValue(notFound);
    const out = await send({ pdf: pdfFrom(PDF) });

    expect(out.ok).toBe(false);
    expect(names()).toEqual(["quotation_sent_v2"]);
    expect(DB.whatsapp_messages[0].status).toBe("failed");
  });

  /* A template created at Meta WITH a document header cannot be sent
     without one, and there is no text-only twin left to use instead.
     So the answer is to say the PDF is missing, not to send something
     that no longer carries the thing the message is about. */
  it("refuses to send at all when there is no PDF to attach", async () => {
    const out = await send();
    expect(out.ok).toBe(false);
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(parkDocument).not.toHaveBeenCalled();
  });

  it("DOES NOT SEND when the PDF cannot be parked, and says why in plain English", async () => {
    parkDocument.mockResolvedValue({ ok: false, error: "That quotation PDF is too large for WhatsApp to accept." });
    const out = await send({ pdf: pdfFrom(PDF) });

    expect(out.ok).toBe(false);
    expect(out.reason).toBe("That quotation PDF is too large for WhatsApp to accept.");
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(DB.whatsapp_messages).toHaveLength(0);
  });

  it("does not park it twice when the same message is asked for again", async () => {
    DB.settings = [{ company_id: "c1", data: { whatsapp: { auto: { quotationSent: true } } } }];
    await send({ pdf: pdfFrom(PDF) });
    const again = await send({ pdf: pdfFrom(PDF), manual: false, trigger: "quotation shared" });
    expect(again.alreadySent).toBe(true);
    expect(parkDocument).toHaveBeenCalledTimes(1);
  });

  it("is the ONLY message that carries a file — the follow-up never does", async () => {
    /* The follow-up names the day the quotation was shared. */
    DB.quotes = [{ ...FULL_QUOTE, data: { ...FULL_QUOTE.data, date: "2026-11-12" } }];
    await send({ template: "quotation_followup", pdf: pdfFrom(PDF) });
    expect(parkDocument).not.toHaveBeenCalled();
    expect(sendTemplate.mock.calls[0][0].document).toBeNull();
    expect(names()).toEqual(["quotation_followup_v2"]);
  });
});

describe("the proforma, which carries its own document and its own wording", () => {
  const sendPi = (over = {}) => send({
    template: "proforma_sent", recordType: "proforma", recordId: "p1",
    extra: { amount: 47200 }, ...over,
  });

  it("sends proforma_sent under its own name, with no _v2 and no fallback", async () => {
    const out = await sendPi({ pdf: pdfFrom(PDF) });
    expect(out.ok).toBe(true);
    /* Created once, so there is no older name to try and none to fall back
       to — one call, not two. */
    expect(names()).toEqual(["proforma_sent"]);
  });

  it("attaches the file named for the document it actually is", async () => {
    await sendPi({ pdf: pdfFrom(PDF) });
    expect(parkDocument.mock.calls[0][1].filename).toBe("Proforma_TZ-PI-26-27-0134.pdf");
    expect(sendTemplate.mock.calls[0][0].document).toEqual({
      link: "https://crm.ttpldelhi.com/api/wa-doc?t=tok",
      filename: "Proforma_TZ-PI-26-27-0134.pdf",
    });
  });

  it("tells the customer the figure that is printed on the document", async () => {
    await sendPi({ pdf: pdfFrom(PDF) });
    expect(sendTemplate.mock.calls[0][0].values)
      .toEqual(["Rahul Verma", "TZ/PI/26-27/0134", "47,200", "30 Nov 2026"]);
  });

  /* A PROFORMA IS A REQUEST FOR MONEY AND THE DOCUMENT IS THE REQUEST.
     The quotation message has an older text-only version to drop back to;
     this one does not, and announcing a proforma invoice without attaching
     it is worse than saying nothing. */
  it("REFUSES rather than announcing a proforma it cannot attach", async () => {
    const out = await sendPi();
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("carries the document itself");
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(uploadDocument).not.toHaveBeenCalled();
  });

  it("will not send the advance reminder with no figure to name", async () => {
    const out = await send({
      template: "proforma_advance_reminder", recordType: "proforma", recordId: "p1", extra: {},
    });
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("Amount");
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it("sends the advance reminder as text, naming the amount asked for", async () => {
    const out = await send({
      template: "proforma_advance_reminder", recordType: "proforma", recordId: "p1",
      extra: { amount: 23600 },
    });
    expect(out.ok).toBe(true);
    expect(sendTemplate.mock.calls[0][0].document).toBeNull();
    expect(sendTemplate.mock.calls[0][0].values)
      .toEqual(["Rahul Verma", "TZ/PI/26-27/0134", "23,600", "12 Nov 2026"]);
  });

  /* The wording of a proforma message must never be a quotation's. */
  it("refuses a quotation message pointed at a proforma", async () => {
    const out = await send({ template: "quotation_sent", recordType: "proforma", recordId: "p1" });
    expect(out.ok).toBe(false);
    expect(sendTemplate).not.toHaveBeenCalled();
  });
});

describe("a value the record does not have", () => {
  const strip = (field) => {
    const data = { ...FULL_QUOTE.data };
    delete data[field];
    DB.quotes = [{ ...FULL_QUOTE, data }];
  };

  it("SKIPS THE SEND rather than filling the blank with a stand-in", async () => {
    strip("number");
    const out = await send({ pdf: pdfFrom(PDF) });

    expect(out.ok).toBe(false);
    expect(out.reason).toContain("Quotation number");
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(uploadDocument).not.toHaveBeenCalled();
  });

  it("writes the skip into the history, so somebody can see it and fix it", async () => {
    strip("number");
    await send({ pdf: pdfFrom(PDF) });

    const row = DB.whatsapp_messages[0];
    expect(row.status).toBe("failed");
    expect(row.error).toContain("Quotation number");
    expect(row.customer_id).toBe("cu1");
    expect(row.record_id).toBe("q1");
  });

  it("names every missing field, not just the first", async () => {
    DB.quotes = [{ ...FULL_QUOTE, data: {} }];
    /* With the PDF, so the header check passes and the blanks are what
       is actually being tested here. */
    const out = await send({ pdf: pdfFrom(PDF) });
    expect(out.reason).toContain("Quotation number");
    expect(out.reason).toContain("Product");
    expect(out.reason).toContain("Valid till");
  });

  it("a skipped message does not block the real one later", async () => {
    strip("number");
    await send({ pdf: pdfFrom(PDF) });
    expect(DB.whatsapp_messages[0].status).toBe("failed");

    DB.quotes = [{ ...FULL_QUOTE }];
    const out = await send({ pdf: pdfFrom(PDF) });
    expect(out.ok).toBe(true);
  });

  it("still sends when every blank has a value", async () => {
    const out = await send({ template: "payment_received", recordType: "bill", recordId: "b1" });
    expect(out.ok).toBe(true);
  });
});

describe("the preview", () => {
  const preview = (over = {}) => previewMessage(makeClient(), { ...ARGS, ...over });

  it("names the file that will be attached, and the template Meta will be asked for", async () => {
    const out = await preview({ pdf: pdfFrom(PDF) });
    expect(out.documentName).toBe("Quotation_TZ-26-27-0311.pdf");
    expect(out.metaTemplate).toBe("quotation_sent_v2");
    expect(out.willNotSend).toBe(false);
  });

  it("warns before anybody presses Send that the record has a hole in it", async () => {
    DB.quotes = [{ ...FULL_QUOTE, data: { number: "TZ/1" } }];
    const out = await preview({ pdf: pdfFrom(PDF) });
    expect(out.willNotSend).toBe(true);
    expect(out.missing).toContain("Product");
  });

  /* THE PREVIEW SAYS WHY, rather than offering a send that cannot work.
     quotation_sent_v2 is created at Meta with the quotation as its
     header and has no text-only twin, so there is no second template to
     name here -- only a reason to show the person at the screen. */
  it("says the PDF is missing rather than naming a template it cannot send", async () => {
    const out = await preview();
    expect(out.documentName).toBe("");
    expect(out.metaTemplate).toBe("");
    expect(out.documentNote).toContain("without one");
  });
});

/* ── the gate, on the path that actually sends ───────────────────────────
   These drive sendMessage itself rather than checkSend directly. A rule
   that holds in the helper but is never reached from the daily job or a
   button is not a rule, and the first version of this gate was exactly
   that: written, tested in isolation, and skipped by every real caller. */
describe("what the sender refuses before anything leaves", () => {
  it("will not put a dirham invoice through the rupee reminder", async () => {
    DB.payment_bills = [{
      id: "b2", company_id: "c1", customer_id: "cu1", invoice_no: "TZ/INV/0051",
      customer_name: "Acme", amount: 4500, amount_paid: 0,
      due_date: "2026-12-30", currency: "AED",
    }];
    const out = await send({
      template: "payment_due_reminder", recordType: "bill", recordId: "b2",
    });
    /* Not refused — redirected. The message the customer is owed still
       goes, in the wording that can state their currency. */
    expect(out.ok).toBe(true);
    expect(names()).toEqual(["payment_overdue_reminder_fx"].slice(0, 0)
      .concat(["payment_due_reminder_fx"]));
  });

  it("keeps a rupee invoice on the rupee reminder", async () => {
    DB.payment_bills = [{
      id: "b3", company_id: "c1", customer_id: "cu1", invoice_no: "TZ/INV/0052",
      customer_name: "Acme", amount: 118000, amount_paid: 0,
      due_date: "2026-12-30", currency: "INR",
    }];
    await send({ template: "payment_due_reminder", recordType: "bill", recordId: "b3" });
    expect(names()).toEqual(["payment_due_reminder_v2"]);
  });

  it("sends the rupee half when the record names no currency at all", async () => {
    DB.payment_bills = [{
      id: "b4", company_id: "c1", customer_id: "cu1", invoice_no: "TZ/INV/0053",
      customer_name: "Acme", amount: 118000, amount_paid: 0, due_date: "2026-12-30",
    }];
    await send({ template: "payment_due_reminder", recordType: "bill", recordId: "b4" });
    expect(names()).toEqual(["payment_due_reminder_v2"]);
  });

  /* A BLANK THAT WOULD RUN ONTO A SECOND LINE.

     Meta refuses a newline in a blank, so the brief says to collapse
     whitespace -- and waText does, joining the pieces with ", " rather
     than refusing the send. That is the better answer: a stray line
     break in a quotation number should not stop a customer being told
     their quotation is ready. checkSend's newline branch stays as a
     guard for anything that builds values without buildParams; nothing
     in the CRM does, which is why this asserts the collapsing instead. */
  it("flattens a value that would have run onto a second line", async () => {
    DB.quotes = [{
      ...FULL_QUOTE,
      data: { ...FULL_QUOTE.data, number: "TZ/26-27/0311\nrevised" },
    }];
    const out = await send({ pdf: pdfFrom(PDF) });
    expect(out.ok).toBe(true);
    const sent = sendTemplate.mock.calls.at(-1)[0];
    const values = (sent.params ?? sent.values ?? []).map(String);
    expect(values.join(" ")).toContain("TZ/26-27/0311, revised");
    for (const v of values) expect(v, `“${v}” has a line break`).not.toMatch(/[\n\r\t]/);
  });

  it("never lets a line break reach Meta in any blank", async () => {
    DB.payment_bills = [{
      id: "b5", company_id: "c1", customer_id: "cu1",
      invoice_no: "TZ/INV/0054\nduplicate", customer_name: "Acme",
      amount: 118000, amount_paid: 0, due_date: "2026-12-30", currency: "INR",
    }];
    await send({ template: "payment_due_reminder", recordType: "bill", recordId: "b5" });
    const sent = sendTemplate.mock.calls.at(-1)[0];
    for (const v of (sent.params ?? sent.values ?? []).map(String)) {
      expect(v).not.toMatch(/[\n\r\t]/);
    }
  });
});
