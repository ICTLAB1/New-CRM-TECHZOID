import { describe, expect, it } from "vitest";
import { accountQuotesUrl } from "./accountLink";

describe("the link to the website account", () => {
  it("uses the website's origin only", () => {
    expect(accountQuotesUrl("https://techzoidtechnologies.com")).toBe("https://techzoidtechnologies.com/account/quotes");
    expect(accountQuotesUrl("techzoidtechnologies.com/about?x=1")).toBe("https://techzoidtechnologies.com/account/quotes");
  });
  it("refuses anything that is not plainly https", () => {
    expect(accountQuotesUrl("javascript:alert(1)")).toBeNull();
    expect(accountQuotesUrl("http://example.com")).toBeNull();
    expect(accountQuotesUrl("")).toBeNull();
    expect(accountQuotesUrl(null)).toBeNull();
  });
});
