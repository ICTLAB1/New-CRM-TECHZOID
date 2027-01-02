import { describe, expect, it } from "vitest";
import { stageLabel, stageTone, tallyValue } from "./accountWords";
import type { Tally } from "./accountSummary";

const tally = (o: Partial<Tally> = {}): Tally =>
  ({ count: 1, value: 118000, currency: "INR", mixedCurrency: false, ...o }) as Tally;

describe("what we call a stage", () => {
  it("says what a person would say", () => {
    expect(stageLabel("customer")).toBe("Active customer");
    expect(stageLabel("lost")).toBe("Lost");
    expect(stageLabel("negotiation")).toBe("Negotiation");
  });

  it("calls a record with no stage Open, not blank", () => {
    expect(stageLabel("")).toBe("Open");
    expect(stageLabel(undefined)).toBe("Open");
  });

  it("prints a stage it does not know rather than hiding it", () => {
    expect(stageLabel("dormant")).toBe("Dormant");
  });
});

describe("the colour that stage carries", () => {
  it("is green for a customer and red for a lost one", () => {
    expect(stageTone("customer")).toBe("good");
    expect(stageTone("won")).toBe("good");
    expect(stageTone("lost")).toBe("bad");
  });

  it("is neutral for anything unrecognised, NOT good", () => {
    /* A stage this build does not know is not a reason to tell somebody
       the account is healthy. */
    expect(stageTone("dormant")).toBe("neutral");
    expect(stageTone("")).toBe("neutral");
    expect(stageTone(undefined)).toBe("neutral");
  });

  it("does not care about letter case", () => {
    expect(stageTone("CUSTOMER")).toBe("good");
  });
});

describe("a tally, read out", () => {
  it("shows the money when there is some", () => {
    expect(tallyValue(tally())).toMatch(/1,18,000/);
  });

  it("shows an em dash when nothing has been raised", () => {
    expect(tallyValue(tally({ count: 0 }))).toBe("—");
  });

  it("REFUSES to add across currencies", () => {
    /* The count stays true; the sum does not. Printing one anyway is how
       a wrong figure reaches a meeting. */
    expect(tallyValue(tally({ mixedCurrency: true }))).toBe("more than one currency");
  });
});
