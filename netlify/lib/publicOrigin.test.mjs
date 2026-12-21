import { describe, expect, it } from "vitest";

import { publicOrigin } from "./publicOrigin.mjs";
import { publicOrigin as fromPortal } from "../functions/portal-link.mjs";
import { publicOrigin as fromRequisition } from "../functions/requisition-send.mjs";

/**
 * The address every emailed link is built on.
 *
 * THE BUG THIS EXISTS FOR. There were two copies of this rule, one per
 * endpoint, and they disagreed. The portal's accepted a query string —
 * "https://host?x=1" — and the link became
 * "https://host?x=1/portal/<token>", which puts a secret in a path
 * under a query and reaches nothing. Whether a link worked depended on
 * which endpoint had built it.
 *
 * Every host below is invented.
 */

const at = (CRM_PUBLIC_URL) => publicOrigin({ CRM_PUBLIC_URL });

describe("the public origin", () => {
  it("takes a plain https host", () => {
    expect(at("https://crm.example.test")).toBe("https://crm.example.test");
  });

  it("takes a port, and trims a trailing slash", () => {
    expect(at("https://crm.example.test:8443")).toBe("https://crm.example.test:8443");
    expect(at("https://crm.example.test/")).toBe("https://crm.example.test");
    expect(at("  https://crm.example.test//  ")).toBe("https://crm.example.test");
  });

  it("REFUSES A QUERY STRING, which is the one that shipped", () => {
    expect(at("https://crm.example.test?x=1")).toBe("");
    expect(at("https://crm.example.test#x")).toBe("");
  });

  it("refuses a path, because the token is appended to this", () => {
    expect(at("https://crm.example.test/app")).toBe("");
  });

  it("REFUSES CREDENTIALS BEFORE THE HOST", () => {
    /* "https://real.example.test@evil.example.test" reads as the real
       site to a person and resolves to the other one. The link carries
       a secret, so where it points is the whole question. */
    expect(at("https://crm.example.test@elsewhere.example.test")).toBe("");
  });

  it("refuses http, because these links carry a secret", () => {
    expect(at("http://crm.example.test")).toBe("");
  });

  it("says nothing rather than guessing when it is not set", () => {
    expect(at("")).toBe("");
    expect(at(undefined)).toBe("");
    expect(publicOrigin({})).toBe("");
  });

  it("IS THE SAME RULE ON BOTH ENDPOINTS", () => {
    /* The point of the shared module. If these ever drift apart again,
       this is what says so. */
    expect(fromPortal).toBe(publicOrigin);
    expect(fromRequisition).toBe(publicOrigin);
  });
});
