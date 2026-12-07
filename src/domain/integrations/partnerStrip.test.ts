import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SIGNATURE_IMAGE_ALT, SIGNATURE_IMAGE_PATH } from "./emailIdentity";
/* THE SERVER'S COPY, imported here only because a test can — the same
   arrangement as reviewInvite.test.ts, and for the same reason: the two
   sides deliberately do not import each other, so this is the only way to
   prove they agree. Untyped on purpose; the browser build never sees it. */
// @ts-expect-error — JavaScript module, deliberately untyped. See above.
import * as server from "../../../netlify/lib/partnerStrip.mjs";

const ROOT = join(import.meta.dirname, "..", "..", "..");

describe("the two copies of the signature strip", () => {
  /* ── WHY THIS TEST EXISTS ─────────────────────────────────────────
     The strip is resolved in the browser for quotations and in Node for
     the renewal and payment reminders. Two copies of a path is a broken
     image in an inbox the day one of them moves — and it is the biggest
     picture in the message, so it is the one a customer notices. */

  it("POINT AT THE SAME FILE", () => {
    expect(server.SIGNATURE_IMAGE_PATH).toBe(SIGNATURE_IMAGE_PATH);
  });

  it("SAY THE SAME THING WHEN PICTURES ARE OFF", () => {
    /* Outlook blocks images by default, so for a large share of readers
       the alt text IS the strip. */
    expect(server.SIGNATURE_IMAGE_ALT).toBe(SIGNATURE_IMAGE_ALT);
  });

  it("NAME ARTWORK THAT IS ACTUALLY THERE", () => {
    /* The guard emailIdentity.test.ts already keeps on the browser side,
       repeated here because the server now names the file too. The
       opposite shipped once: the code pointed at this path before anybody
       had put a file at it, and every signature went out as a broken-image
       icon with its alt text spilling out underneath. */
    expect(existsSync(join(ROOT, "public", SIGNATURE_IMAGE_PATH.replace(/^\//, "")))).toBe(true);
  });
});

describe("the address the server builds", () => {
  const ORIGIN = { CRM_PUBLIC_URL: "https://crm.example.com" };

  it("is absolute, because a mail client has no page to resolve against", () => {
    expect(server.partnerStripUrl({}, ORIGIN)).toBe(
      `https://crm.example.com${SIGNATURE_IMAGE_PATH}`,
    );
  });

  it("IS NOTHING AT ALL WHEN THE SITE ADDRESS IS NOT CONFIGURED", () => {
    /* Not the bare path. "/brand/email-signature.png" in an email is a grey
       box with a question mark in it. No strip loses artwork; a broken one
       loses the reader's confidence in the message. */
    expect(server.partnerStripUrl({}, {})).toBe("");
    expect(server.partnerStripHtml(server.partnerStripUrl({}, {}), String)).toBe("");
  });

  it("honours a company that points at its own", () => {
    expect(server.partnerStripUrl({ signatureImage: "https://cdn.example/s.png" }, {}))
      .toBe("https://cdn.example/s.png");
  });

  it("resolves a company's relative path against the site", () => {
    expect(server.partnerStripUrl({ signatureImage: "/brand/other.png" }, ORIGIN))
      .toBe("https://crm.example.com/brand/other.png");
  });

  it("A COMPANY CAN SWITCH IT OFF", () => {
    expect(server.partnerStripUrl({ signatureImage: "" }, ORIGIN)).toBe("");
  });

  it("REFUSES ANYTHING THAT IS NOT https", () => {
    /* This renders an <img> into mail going to customers. */
    for (const bad of ["http://cdn.example/s.png", "javascript:alert(1)", "data:image/png;base64,AA"]) {
      expect(server.partnerStripUrl({ signatureImage: bad }, ORIGIN), bad).toBe("");
      expect(server.partnerStripHtml(bad, String), bad).toBe("");
    }
  });
});

describe("the markup", () => {
  const esc = (v: unknown) =>
    String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

  it("cannot force a phone into a sideways scroll", () => {
    const html = server.partnerStripHtml("https://crm.example.com/brand/x.png", esc);
    expect(html).toContain("max-width:600px");
    expect(html).toContain("width:100%");
  });

  it("carries the alt text", () => {
    expect(server.partnerStripHtml("https://crm.example.com/brand/x.png", esc))
      .toContain(esc(SIGNATURE_IMAGE_ALT));
  });

  it("escapes what it is given", () => {
    const html = server.partnerStripHtml('https://x/"onerror="alert(1)', esc);
    /* Rejected outright by the https shape check — a quote is not a valid
       character in the URL this accepts — so there is nothing to escape. */
    expect(html).toBe("");
  });
});
