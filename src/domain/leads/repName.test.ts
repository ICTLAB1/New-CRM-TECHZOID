import { describe, expect, it } from "vitest";
import { displayName } from "./repName";

describe("the salesperson's name on the public form", () => {
  it("stops a name typed in capitals from shouting at a stranger", () => {
    /* REPORTED in a screenshot of the form: "ABHINAV asked for these so
       your quotation is right first time." */
    expect(displayName("ABHINAV")).toBe("Abhinav");
    expect(displayName("RAVI KUMAR")).toBe("Ravi Kumar");
  });

  it("leaves a name somebody wrote normally exactly as they wrote it", () => {
    expect(displayName("Abhinav")).toBe("Abhinav");
    expect(displayName("Ravi Kumar")).toBe("Ravi Kumar");
    /* Theirs to capitalise, not ours to tidy. */
    expect(displayName("McBride")).toBe("McBride");
    expect(displayName("d'Souza")).toBe("d'Souza");
  });

  it("capitalises the parts inside a shouted name, not just the first letter", () => {
    expect(displayName("O'BRIEN")).toBe("O'Brien");
    expect(displayName("JEAN-PAUL")).toBe("Jean-Paul");
    expect(displayName("R.K. SHARMA")).toBe("R.K. Sharma");
  });

  it("tidies the spacing without inventing a name", () => {
    expect(displayName("  RAVI   KUMAR ")).toBe("Ravi Kumar");
    expect(displayName("")).toBe("");
    expect(displayName(null)).toBe("");
  });
});
