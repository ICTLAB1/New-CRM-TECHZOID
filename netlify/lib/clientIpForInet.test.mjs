import { describe, expect, it } from "vitest";

import { clientIp, clientIpForInet } from "./http.mjs";

/**
 * The caller's IP, as a value an `inet` column will take.
 *
 * ── THE BUG THIS EXISTS FOR, AND IT REACHED A CUSTOMER ───────────────
 *
 * A customer filled in the Microsoft tenant form and was told "That
 * didn't save. Please try again." It never would have. The IP was being
 * written straight into an `inet` column, and the value was not an
 * address — Postgres refused the row, and with it everything they had
 * typed.
 *
 * Both bad values were proved against a real Postgres before this was
 * written:
 *
 *   insert into t values ('unknown')          → invalid input syntax
 *   insert into t values ('49.37.1.2:56789')  → invalid input syntax
 *   insert into t values ('49.37.1.2')        → INSERT 0 1
 *
 * Every address below is invented.
 */

const req = (headers = {}) => ({ headers });

describe("the IP the rate limiter uses", () => {
  it("is still allowed to be a word, because it is only a key there", () => {
    expect(clientIp(req())).toBe("unknown");
  });
});

describe("the IP an inet column is given", () => {
  it("takes a plain IPv4 address", () => {
    expect(clientIpForInet(req({ "x-forwarded-for": "49.37.1.2" }))).toBe("49.37.1.2");
  });

  it("TAKES THE PORT OFF, WHICH IS WHAT AZURE SENDS", () => {
    /* Netlify did not append one, so this only started failing when the
       site moved — and it failed by refusing the whole submission. */
    expect(clientIpForInet(req({ "x-forwarded-for": "49.37.1.2:56789" }))).toBe("49.37.1.2");
  });

  it("reads the first address of a chain, not the proxies behind it", () => {
    expect(clientIpForInet(req({ "x-forwarded-for": "49.37.1.2, 10.0.0.1" }))).toBe("49.37.1.2");
  });

  it("NEVER PASSES ON \"unknown\"", () => {
    /* The value clientIp invents when no header arrived at all. It is
       the one that broke the tenant form. */
    expect(clientIpForInet(req())).toBe(null);
    expect(clientIpForInet(req({ "x-forwarded-for": "" }))).toBe(null);
  });

  it("refuses an address that is not one", () => {
    expect(clientIpForInet(req({ "x-forwarded-for": "299.1.1.1" }))).toBe(null);
    expect(clientIpForInet(req({ "x-forwarded-for": "not-an-ip" }))).toBe(null);
    expect(clientIpForInet(req({ "x-forwarded-for": "1.2.3" }))).toBe(null);
  });

  it("keeps IPv6, colons and all, and unwraps the brackets", () => {
    expect(clientIpForInet(req({ "x-forwarded-for": "2001:db8::1" }))).toBe("2001:db8::1");
    expect(clientIpForInet(req({ "x-forwarded-for": "[2001:db8::1]" }))).toBe("2001:db8::1");
  });

  it("prefers the platform's own header over the forwarded chain", () => {
    expect(clientIpForInet(req({
      "x-nf-client-connection-ip": "49.37.1.2",
      "x-forwarded-for": "10.0.0.1",
    }))).toBe("49.37.1.2");
  });

  it("LOSES THE ADDRESS RATHER THAN THE SUBMISSION", () => {
    /* The whole point. The IP is a note about who sent something; the
       answers are what somebody sat and typed. Given the choice, the
       note goes. */
    expect(clientIpForInet(req({ "x-forwarded-for": "garbage" }))).toBe(null);
  });
});
