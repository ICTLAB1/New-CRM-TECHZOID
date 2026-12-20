import { describe, it, expect } from "vitest";
import { OBJ_TONES, initialsOf, toneOf } from "./avatar";

describe("the initials on a row", () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsOf("Acme Manufacturing")).toBe("AM");
    expect(initialsOf("TechRyde Private Limited")).toBe("TP");
  });

  it("copes with one word, and with none", () => {
    expect(initialsOf("Infosys")).toBe("I");
    expect(initialsOf("")).toBe("?");
    expect(initialsOf(null)).toBe("?");
    expect(initialsOf(undefined)).toBe("?");
  });

  it("steps over punctuation rather than printing it", () => {
    expect(initialsOf("Zoho (India) Pvt. Ltd.")).toBe("ZI");
    expect(initialsOf("---")).toBe("?");
  });

  it("DROPS M/s, which names nobody", () => {
    // Half the customer list is "M/s. Something", and squares reading MS
    // all the way down are worse than no squares at all.
    expect(initialsOf("  M/s.  Kapoor   Traders ")).toBe("KT");
    expect(initialsOf("M/S Delta Systems")).toBe("DS");
    expect(initialsOf("Ms Office Solutions")).toBe("OS");
    // …but not a real word that merely starts with those letters.
    expect(initialsOf("Mscorp Technologies")).toBe("MT");
  });

  it("reads a name that is not in Latin letters", () => {
    expect(initialsOf("भारत इलेक्ट्रॉनिक्स")).toBe("भइ");
  });
});

describe("which tint a name takes", () => {
  it("IS THE SAME EVERY TIME FOR THE SAME NAME", () => {
    // The whole point: sorting, filtering or paging the table must not
    // repaint anybody's square.
    expect(toneOf("Acme Manufacturing")).toBe(toneOf("Acme Manufacturing"));
    expect(toneOf("Acme Manufacturing")).toBe(toneOf("  acme manufacturing  "));
  });

  it("stays inside the seven tints the tokens define", () => {
    const names = ["Acme", "TechRyde", "Infosys", "Wipro", "Zoho", "", "भारत", "A".repeat(400)];
    for (const n of names) {
      const tone = toneOf(n);
      expect(tone).toBeGreaterThanOrEqual(1);
      expect(tone).toBeLessThanOrEqual(OBJ_TONES);
      expect(Number.isInteger(tone)).toBe(true);
    }
  });

  it("does not put every company on the same tint", () => {
    const names = ["Acme", "TechRyde", "Infosys", "Wipro", "Zoho Corp", "Kapoor Traders", "Delta Systems"];
    expect(new Set(names.map(toneOf)).size).toBeGreaterThan(2);
  });
});
