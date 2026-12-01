import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mintPortalToken, portalUrlFor, websiteLinkExpiry, websiteLinkLabel, WEBSITE_LINK_HOURS } from "./websitePortal.mjs";
import { hashToken, looksLikeToken } from "./portalToken.mjs";

describe("a link minted for the website", () => {
  it("is a token the portal itself accepts, and hashes the way the portal looks it up", () => {
    const { token, hash } = mintPortalToken();
    expect(looksLikeToken(token)).toBe(true);
    expect(token).toHaveLength(43);
    expect(hash).toBe(hashToken(token));
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
  });
  it("is different every time", () => {
    expect(mintPortalToken().token).not.toBe(mintPortalToken().token);
  });
  it("expires in a day, not a month", () => {
    const now = Date.UTC(2026, 11, 1, 10, 0, 0);
    expect(Date.parse(websiteLinkExpiry(now)) - now).toBe(WEBSITE_LINK_HOURS * 3600_000);
    expect(WEBSITE_LINK_HOURS).toBe(24);
  });
  it("says where it came from", () => {
    expect(websiteLinkLabel("asha@acme.example")).toBe("Website account (asha@acme.example)");
    expect(websiteLinkLabel("")).toBe("Website account (customer)");
  });
  it("builds the same URL shape the CRM's own links use", () => {
    expect(portalUrlFor("https://crm.example/", "abc")).toBe("https://crm.example/?portal=abc");
  });
});
