import { describe, expect, it } from "vitest";
import { publicOrigin } from "../functions/portal-link.mjs";

/**
 * Where a customer's portal link points.
 *
 * A portal link is a bearer credential that gets emailed to a customer: it
 * opens their quotation without a password. On Netlify this address came
 * from `process.env.URL`, which that host sets itself, with the request's
 * own Host header as a fallback. On Azure neither is trustworthy — `URL` is
 * not set, and the Host header is whatever the caller addressed the
 * Function App by.
 *
 * So the rule is: configured, https, or refuse. Each case below is one way
 * a link could otherwise end up pointing somewhere nobody meant to publish.
 *
 * IN netlify/lib/ RATHER THAN BESIDE THE CODE IT TESTS, because Netlify
 * deploys every file in netlify/functions/ as a function and a name with a
 * dot in it is illegal — which fails the whole site's build, not just that
 * one function. portalEndpoints.test.mjs enforces it.
 */

describe("the origin a portal link is built on", () => {
  it("uses the configured public address", () => {
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://crm.ttpldelhi.com" })).toBe("https://crm.ttpldelhi.com");
  });

  it("drops a trailing slash, so the link never has a double one", () => {
    /* portalUrlFor appends "/?portal=…", so "https://x/" would produce
       "https://x//?portal=…" — which works, looks broken, and is the kind
       of thing a customer forwards to ask whether it is genuine. */
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://crm.ttpldelhi.com/" })).toBe("https://crm.ttpldelhi.com");
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://crm.ttpldelhi.com///" })).toBe("https://crm.ttpldelhi.com");
  });

  it("ignores the whitespace a copy-paste into a portal leaves behind", () => {
    expect(publicOrigin({ CRM_PUBLIC_URL: "  https://crm.ttpldelhi.com  " })).toBe("https://crm.ttpldelhi.com");
  });

  it("FAILS CLOSED WHEN IT IS NOT SET, rather than guessing", () => {
    /* The handler turns "" into "Not available just now." An unset setting
       is a deployment that is not finished; inventing an address for it is
       how a link to a host nobody published reaches a customer. */
    expect(publicOrigin({})).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: "" })).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: "   " })).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: undefined })).toBe("");
  });

  it("REFUSES ANYTHING THAT IS NOT PLAIN HTTPS", () => {
    /* The link carries a token. http would put it on the wire in clear,
       and the other shapes are ways of smuggling somewhere else into what
       is meant to be a bare origin. */
    expect(publicOrigin({ CRM_PUBLIC_URL: "http://crm.ttpldelhi.com" })).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: "crm.ttpldelhi.com" })).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: "ftp://crm.ttpldelhi.com" })).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: "javascript:alert(1)" })).toBe("");
  });

  it("REFUSES AN ORIGIN THAT CARRIES A PATH OR A SECOND HOST", () => {
    /* "https://evil.example/https://crm…" is a URL whose host is evil's.
       A bare origin has no path at all, so anything past the host is
       refused rather than trimmed — trimming is where the clever
       bypasses live. */
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://crm.ttpldelhi.com/app" })).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://evil.example/https://crm.ttpldelhi.com" })).toBe("");
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://a.example https://b.example" })).toBe("");
  });

  it("reads the real environment when given nothing", () => {
    /* The handler calls it with no argument, so the default must be the
       live environment and not an empty object that silently refuses
       every link in production. */
    const before = process.env.CRM_PUBLIC_URL;
    try {
      process.env.CRM_PUBLIC_URL = "https://example.invalid";
      expect(publicOrigin()).toBe("https://example.invalid");
    } finally {
      if (before === undefined) delete process.env.CRM_PUBLIC_URL;
      else process.env.CRM_PUBLIC_URL = before;
    }
  });
});
