import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  hashPortalToken, isOnboardingUrl, isPortalUrl, isQuotingUrl, linkState, looksLikeToken,
  newPortalToken, portalLink, quotingLink, readPortalToken, readQuotingToken,
} from "./token";

describe("the secret in a portal link", () => {
  /* 22 characters, not the 43 this once asserted. The link was shortened
     so it fits on one line in an email and in WhatsApp — see the note on
     TOKEN_BYTES. 128 bits is still beyond guessing against a rate-limited
     endpoint on a link that expires in 30 days. */
  it("is 128 bits, url-safe, and never the same twice", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const token = newPortalToken();
      expect(token).toHaveLength(22);
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(seen.has(token)).toBe(false);
      seen.add(token);
    }
  });

  /* THE ONE THAT MATTERS. The browser stores a hash; the server recomputes it
     from the token in the URL and looks the row up by it. If these two ever
     compute it differently, every link in the field stops working. */
  it("hashes exactly as the server does", async () => {
    for (const token of [newPortalToken(), newPortalToken(), "a".repeat(43)]) {
      const here = await hashPortalToken(token);
      const there = createHash("sha256").update(token, "utf8").digest("hex");
      expect(here).toBe(there);
      expect(here).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("agrees with the database's own check constraint on the hash", async () => {
    /* supabase/021_portal_tokens.sql: token_hash ~ '^[0-9a-f]{64}$' */
    expect(await hashPortalToken(newPortalToken())).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("reading a portal link", () => {
  it("finds the token", () => {
    const token = newPortalToken();
    expect(readPortalToken({ search: `?portal=${token}` })).toBe(token);
  });

  it("is not a portal link without one", () => {
    expect(readPortalToken({ search: "" })).toBe("");
    expect(readPortalToken({ search: "?lead=K7QM2P" })).toBe("");
  });

  /* A malformed token never reaches the network: the page says "ask for a
     fresh link" without a request, and a probe costs nothing to refuse. */
  it("refuses rubbish before it becomes a request", () => {
    expect(readPortalToken({ search: "?portal=short" })).toBe("");
    expect(readPortalToken({ search: "?portal=" + "x".repeat(400) })).toBe("");
    expect(looksLikeToken("' or 1=1 --")).toBe(false);
  });

  it("builds the short shape, without doubling the slash", () => {
    expect(portalLink("https://crm.ttpldelhi.com/", "abc")).toBe("https://crm.ttpldelhi.com/p/abc");
    expect(portalLink("https://crm.ttpldelhi.com", "abc")).toBe("https://crm.ttpldelhi.com/p/abc");
  });

  it("treats a bare host as a host, not as a path", () => {
    /* "quote.techzoidtechnologies.com/p/abc" with no scheme is a relative
       path to a browser, and resolves against whatever page it was pasted
       into — which is not the company's domain. */
    expect(portalLink("quote.techzoidtechnologies.com", "abc"))
      .toBe("https://quote.techzoidtechnologies.com/p/abc");
  });

  it("reads back the link it just built", () => {
    const token = newPortalToken();
    const url = new URL(portalLink("https://quote.techzoidtechnologies.com", token));
    expect(isPortalUrl(url)).toBe(true);
    expect(readPortalToken(url)).toBe(token);
  });

  /* EVERY LINK ALREADY ISSUED IS IN SOMEBODY'S INBOX. The query shape is not
     deprecated, it is permanent — the same promise the lead links made. */
  it("still reads the long shape, which is never going away", () => {
    const token = newPortalToken();
    expect(readPortalToken({ pathname: "/", search: `?portal=${token}` })).toBe(token);
    expect(isPortalUrl({ pathname: "/", search: `?portal=${token}` })).toBe(true);
  });

  it("refuses rubbish in the short shape too", () => {
    expect(readPortalToken({ pathname: "/p/short", search: "" })).toBe("");
    expect(isPortalUrl({ pathname: "/p/short", search: "" })).toBe(true);
  });

  it("leaves other paths alone", () => {
    expect(isPortalUrl({ pathname: "/r/K7QM2P", search: "" })).toBe(false);
    expect(isPortalUrl({ pathname: "/p/a/b", search: "" })).toBe(false);
    expect(isPortalUrl({ pathname: "/", search: "" })).toBe(false);
  });
});

describe("whether a link still works", () => {
  const now = Date.UTC(2026, 2, 10);
  const iso = (offsetDays: number) => new Date(now + offsetDays * 86400000).toISOString();

  it("is live until it expires", () => {
    expect(linkState({ revokedAt: null, expiresAt: iso(1) }, now)).toBe("live");
    expect(linkState({ revokedAt: null, expiresAt: iso(-1) }, now)).toBe("expired");
  });

  it("counts as revoked even if it had not expired", () => {
    expect(linkState({ revokedAt: iso(-2), expiresAt: iso(10) }, now)).toBe("revoked");
  });
});

describe("a link that arrived broken", () => {
  /* THE BUG THIS PINS. A mail client wrapped a portal link across two lines,
     so the browser received `?portal=Xk3p_Q`. The app routed on the token
     being VALID, so an invalid one was not a portal link at all — and the
     customer landed on the sign-in screen of a CRM they have no account for.
     Presence and validity are two different questions and now have two
     different functions. */
  it("is still a portal link, even truncated", () => {
    expect(isPortalUrl({ search: "?portal=Xk3p_Q" })).toBe(true);
    expect(readPortalToken({ search: "?portal=Xk3p_Q" })).toBe("");
  });

  it("is a portal link even with the token missing entirely", () => {
    expect(isPortalUrl({ search: "?portal=" })).toBe(true);
  });

  it("and a page that is not one is left alone", () => {
    expect(isPortalUrl({ search: "" })).toBe(false);
    expect(isPortalUrl({ search: "?lead=K7QM2P" })).toBe(false);
  });
});

describe("the supplier's quoting link", () => {
  const at = (pathname: string, search = "") => ({ pathname, search });

  it("is recognised by its own path", () => {
    expect(isQuotingUrl(at("/rfq/abc123XYZ_token-here-padded-to-32-plus"))).toBe(true);
    expect(isQuotingUrl(at("/rfq/abc123XYZ_token-here-padded-to-32-plus/"))).toBe(true);
    expect(isQuotingUrl(at("/", "?rfq=abc123XYZ_token-here-padded-to-32-plus"))).toBe(true);
  });

  it("IS NOT CONFUSED WITH THE OTHER PUBLIC PAGES", () => {
    /* All three are decided in one place in App.tsx, in order. A path
       that matched two of them would draw whichever came first and
       nobody would know why. */
    expect(isQuotingUrl(at("/f/abc123XYZ_token-here-padded-to-32-plus"))).toBe(false);
    expect(isQuotingUrl(at("/p/abc123XYZ_token-here-padded-to-32-plus"))).toBe(false);
    expect(isQuotingUrl(at("/r/ABC123"))).toBe(false);
    expect(isOnboardingUrl(at("/rfq/abc123XYZ_token-here-padded-to-32-plus"))).toBe(false);
    expect(isPortalUrl(at("/rfq/abc123XYZ_token-here-padded-to-32-plus"))).toBe(false);
  });

  it("reads the token out of either shape", () => {
    expect(readQuotingToken(at("/rfq/abc123XYZ_token-here-padded-to-32-plus"))).toBe("abc123XYZ_token-here-padded-to-32-plus");
    expect(readQuotingToken(at("/", "?rfq=abc123XYZ_token-here-padded-to-32-plus"))).toBe("abc123XYZ_token-here-padded-to-32-plus");
  });

  it("REFUSES ANYTHING THAT IS NOT TOKEN-SHAPED", () => {
    /* A mail client that broke the link across two lines, or somebody
       poking at the path. Either way the page must say "ask for a fresh
       one" rather than send nonsense to the server. */
    expect(readQuotingToken(at("/rfq/"))).toBe("");
    expect(readQuotingToken(at("/rfq/short"))).toBe("");
    /* 31 characters: one short of what the minters produce. */
    expect(readQuotingToken(at("/rfq/" + "a".repeat(31)))).toBe("");
    expect(readQuotingToken(at("/rfq/has%20a%20space%20in%20it%20and%20is%20long%20enough%20otherwise"))).toBe("");
    expect(readQuotingToken(at("/", "?rfq="))).toBe("");
  });

  it("builds a link on a host typed without a scheme", () => {
    expect(quotingLink("crm.example.test", "tok")).toBe("https://crm.example.test/rfq/tok");
    expect(quotingLink("https://crm.example.test/", "tok")).toBe("https://crm.example.test/rfq/tok");
  });
});

describe("links issued before the shortening", () => {
  it("still pass the shape check", () => {
    /* Every 43-character token already sitting in a customer's inbox has
       to keep working. Refusing them would break a live link to make a
       new one tidier. */
    expect(looksLikeToken("a".repeat(43))).toBe(true);
    expect(looksLikeToken("a".repeat(22))).toBe(true);
  });

  it("but a token shorter than anything we mint is still refused", () => {
    expect(looksLikeToken("a".repeat(21))).toBe(false);
    expect(looksLikeToken("")).toBe(false);
  });
});
