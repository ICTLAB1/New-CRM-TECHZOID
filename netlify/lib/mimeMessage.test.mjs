import { describe, expect, it } from "vitest";
import { buildMimeMessage } from "./mimeMessage.mjs";

/**
 * The message that carries both versions.
 *
 * Graph's JSON message holds one body with one contentType, so a
 * quotation that offers the plain text as well as the designed version
 * has to go as MIME. These pin the properties a mail client actually
 * depends on — get one wrong and the message arrives as a wall of
 * base64, or as an attachment, or not at all.
 */

const CRLF = "\r\n";
const basic = (over = {}) => buildMimeMessage({
  to: "buyer@example.com",
  subject: "Quotation TZ/QT/2627/0101",
  text: "Dear Rajesh,\n\nOur quotation is attached.",
  html: "<p>Dear Rajesh,</p>",
  ...over,
});

/** Pull one part's decoded body out, by its content type. */
function partBody(mime, type) {
  const at = mime.indexOf(`Content-Type: ${type}`);
  if (at < 0) return null;
  const blank = mime.indexOf(CRLF + CRLF, at);
  const end = mime.indexOf(CRLF + "--", blank + 4);
  return Buffer.from(mime.slice(blank + 4, end).replace(/\s+/g, ""), "base64").toString("utf8");
}

describe("the parts a client reads", () => {
  it("CARRIES BOTH VERSIONS, THE TEXT WE WROTE AND THE HTML", () => {
    const m = basic();
    expect(partBody(m, "text/plain")).toBe("Dear Rajesh,\n\nOur quotation is attached.");
    expect(partBody(m, "text/html")).toBe("<p>Dear Rajesh,</p>");
  });

  it("PUTS THE PLAIN TEXT FIRST, because the LAST part is the preferred one", () => {
    /* Reversed, every client would show the plain text and the design
       would never be seen — the opposite of what this is for. */
    const m = basic();
    expect(m.indexOf("text/plain")).toBeLessThan(m.indexOf("text/html"));
    expect(m).toContain("multipart/alternative");
  });

  it("ends every line with CRLF and never a bare newline", () => {
    /* A bare LF in a header is where a message stops being a message. */
    const m = basic();
    expect(m.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("closes every boundary it opens", () => {
    const m = basic({ files: [{ name: "q.pdf", base64: "QUJD" }] });
    for (const b of new Set([...m.matchAll(/boundary="([^"]+)"/g)].map((x) => x[1]))) {
      expect(m).toContain(`--${b}--`);
    }
  });
});

describe("what it does with the awkward cases", () => {
  it("encodes a subject that is not plain ASCII", () => {
    /* Raw UTF-8 in a header arrives as mojibake or not at all. */
    const m = basic({ subject: "Quotation – ₹3,02,965" });
    expect(m).toContain("Subject: =?UTF-8?B?");
    expect(m).not.toContain("Subject: Quotation – ₹");
  });

  it("leaves an ordinary subject legible", () => {
    expect(basic()).toContain("Subject: Quotation TZ/QT/2627/0101");
  });

  it("wraps base64 so no encoded line runs past 76 characters", () => {
    /* RFC 2045's limit is on the ENCODED CONTENT, which is what this
       checks: a header or a boundary is neither. Both are kept under 78
       anyway by the test below, for the agents that fold long lines. */
    const m = basic({ html: "<p>" + "x".repeat(5000) + "</p>" });
    const encoded = m.split(CRLF).filter((l) => /^[A-Za-z0-9+/=]+$/.test(l) && l.length > 20);
    expect(encoded.length).toBeGreaterThan(10);
    for (const line of encoded) expect(line.length).toBeLessThanOrEqual(76);
  });

  it("keeps every header and boundary line under 78 characters", () => {
    const m = basic({ files: [{ name: "q.pdf", base64: "QUJD" }] });
    const structural = m.split(CRLF).filter((l) => /^(--|[A-Z][A-Za-z-]+:)/.test(l));
    for (const line of structural) expect(line.length).toBeLessThanOrEqual(78);
  });

  it("carries the attachment with its name and disposition", () => {
    const m = basic({ files: [{ name: "TZ-QT-0101.pdf", base64: "QUJD", mime: "application/pdf" }] });
    expect(m).toContain("multipart/mixed");
    expect(m).toContain('Content-Disposition: attachment; filename="TZ-QT-0101.pdf"');
  });

  it("sends no alternative wrapper when there is only the text", () => {
    /* An alternative part holding one alternative is packaging some
       clients render as an attachment. */
    const m = buildMimeMessage({ to: "a@b.com", subject: "Note", text: "Just a line." });
    expect(m).not.toContain("multipart/alternative");
    expect(m).toContain('Content-Type: text/plain; charset="UTF-8"');
  });

  it("names no From — the mailbox it is posted through decides that", () => {
    expect(basic()).not.toMatch(/^From:/m);
  });

  it("carries Cc and Reply-To only when there are any", () => {
    expect(basic()).not.toMatch(/^Cc:/m);
    expect(basic()).not.toMatch(/^Reply-To:/m);
    const m = basic({ cc: ["a@b.com", "c@d.com"], replyTo: "vikas@example.com" });
    expect(m).toContain("Cc: a@b.com, c@d.com");
    expect(m).toContain("Reply-To: vikas@example.com");
  });
});
