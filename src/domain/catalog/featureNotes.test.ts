import { describe, expect, it } from "vitest";
import {
  DEFAULT_FEATURE_NOTES, featureTextFor, readFeatureNotes, type FeatureNote,
} from "./featureNotes";

/**
 * REPORTED, with the paragraph written out: "i am talking about the
 * features like for example: for business basic: Microsoft 365 Business
 * Basic includes business-class email with a 50 GB Exchange Online
 * mailbox…"
 */

const NOTES: FeatureNote[] = [
  { id: "1", match: "Business", text: "The Business family." },
  { id: "2", match: "Business Premium", text: "Premium: everything in Standard, plus device management." },
  { id: "3", match: "CFQ7TTC0LDPB", text: "Keyed to the part number rather than the name." },
];

describe("which description a product gets", () => {
  it("matches a phrase anywhere in the name, whatever the case", () => {
    expect(featureTextFor("Microsoft 365 business premium (Annual)", "", NOTES))
      .toBe("Premium: everything in Standard, plus device management.");
  });

  it("TAKES THE LONGEST PHRASE THAT FITS, whichever order they are listed in", () => {
    /* "Business" also matches a Premium line. The more specific phrase
       is the more deliberate one, so it wins. */
    expect(featureTextFor("Microsoft 365 Business Premium", "", NOTES))
      .toBe("Premium: everything in Standard, plus device management.");
    expect(featureTextFor("Microsoft 365 Business Standard", "", NOTES))
      .toBe("The Business family.");
    expect(featureTextFor("Microsoft 365 Business Premium", "", [...NOTES].reverse()))
      .toBe("Premium: everything in Standard, plus device management.");
  });

  it("matches a part number too, which is what a price book row is keyed by", () => {
    expect(featureTextFor("Some product", "CFQ7TTC0LDPB:1P1Y:Annual", NOTES))
      .toBe("Keyed to the part number rather than the name.");
  });

  it("says nothing about a product nobody has described", () => {
    expect(featureTextFor("Veeam Backup Essentials", "VBE-1", NOTES)).toBe("");
    expect(featureTextFor("", "", NOTES)).toBe("");
  });

  it("ignores an entry with half of it filled in", () => {
    const half = readFeatureNotes({ featureNotes: [
      { id: "a", match: "Acrobat", text: "" },
      { id: "b", match: "", text: "An orphan paragraph." },
      { id: "c", match: "Visio", text: "Diagramming." },
    ] });
    expect(half.map((n) => n.match)).toEqual(["Visio"]);
  });
});

describe("whose list it is", () => {
  it("ships the one description that was dictated, word for word", () => {
    const shipped = DEFAULT_FEATURE_NOTES[0]!.text;
    expect(shipped).toContain("50 GB Exchange Online mailbox");
    expect(shipped).toContain("1 TB OneDrive cloud storage per user");
    expect(shipped).toContain("Supports up to 300 users");
    expect(shipped).toContain("Desktop versions of Office applications are not included.");
  });

  it("answers for a Business Basic line out of the box", () => {
    expect(featureTextFor("Microsoft 365 Business Basic (Annual)", "", readFeatureNotes({})))
      .toContain("business-class email");
  });

  it("ships the four editions that were asked for, each answering its own name", () => {
    const notes = readFeatureNotes({});
    const of = (name: string) => featureTextFor(name, "", notes);
    expect(of("Microsoft 365 Business Standard")).toContain("installed desktop");
    expect(of("Microsoft 365 Business Premium")).toContain("Microsoft Intune");
    expect(of("Microsoft 365 E3")).toContain("enterprise edition");
    expect(of("Microsoft 365 E5")).toContain("eDiscovery (Premium)");
  });

  it("DOES NOT LET ONE EDITION ANSWER FOR ANOTHER", () => {
    /* The four differ by exactly the things a customer is paying the
       difference for, so a Standard paragraph under a Premium name is a
       misrepresentation, not a near miss. */
    const notes = readFeatureNotes({});
    const of = (name: string) => featureTextFor(name, "", notes);
    const four = [
      of("Microsoft 365 Business Basic"), of("Microsoft 365 Business Standard"),
      of("Microsoft 365 Business Premium"), of("Microsoft 365 E3"), of("Microsoft 365 E5"),
    ];
    expect(new Set(four).size).toBe(5);
    expect(of("Microsoft 365 Business Premium (Annual)")).not.toContain("Desktop versions of Office");
    expect(of("Microsoft 365 E5 EEA (no Teams)")).toContain("Defender for Office 365 Plan 2");
  });

  it("leaves Office 365 E3 to be written separately, because it is a different product", () => {
    /* Office 365 E3 carries no Windows upgrade rights and no Intune. It
       is not covered by the Microsoft 365 E3 paragraph and must not be
       caught by it. */
    expect(featureTextFor("Office 365 E3", "", readFeatureNotes({}))).toBe("");
  });

  it("describes each edition of Visio, Project and Acrobat separately", () => {
    /* The editions differ by whether the desktop application is there at
       all, which is most of what the customer is paying for. */
    const notes = readFeatureNotes({});
    const of = (name: string) => featureTextFor(name, "", notes);
    expect(of("Visio Plan 1")).toContain("NOT included");
    expect(of("Visio Plan 2")).toContain("desktop application for Windows");
    expect(of("Project Plan 1")).toContain("NOT included");
    expect(of("Project Plan 3")).toContain("desktop client for Windows");
    expect(of("Project Plan 5")).toContain("portfolio selection");
    expect(of("Acrobat Standard")).toContain("Windows only");
    expect(of("Acrobat Pro")).toContain("Windows and macOS");
  });

  it("LETS THE EDITION BEAT THE FAMILY, however the line is named", () => {
    const notes = readFeatureNotes({});
    const of = (name: string) => featureTextFor(name, "", notes);
    /* The family phrase is shorter, so the specific one wins. Both
       spellings of the product name have to land on the same answer. */
    expect(of("Microsoft Visio Plan 2 (Annual)")).toBe(of("Visio Plan 2"));
    expect(of("Microsoft Project Plan 3")).toBe(of("Project Plan 3"));
    expect(of("Adobe Acrobat Pro DC for Teams")).toBe(of("Acrobat Pro"));
    expect(of("Acrobat Pro")).not.toBe(of("Acrobat Standard"));
  });

  it("falls back to the family where the plan is not in the name", () => {
    const notes = readFeatureNotes({});
    expect(featureTextFor("Microsoft Visio", "", notes)).toContain("depends on the plan");
    expect(featureTextFor("Adobe Acrobat", "", notes)).toContain("depend on the edition");
  });

  it("DOES NOT PUT MICROSOFT PROJECT ON A SERVICES LINE CALLED A PROJECT", () => {
    /* "Implementation & Migration Services", unit: Project. A family
       phrase of "Project" would have described Microsoft Project on a
       customer's quotation for consultancy. */
    const notes = readFeatureNotes({});
    expect(featureTextFor("Implementation & Migration Services", "SVC-PROJECT-01", notes)).toBe("");
    expect(featureTextFor("Project management services", "", notes)).toBe("");
  });

  it("keeps every shipped description inside what the box will print", () => {
    for (const note of DEFAULT_FEATURE_NOTES) {
      expect(note.text.length, note.match).toBeLessThanOrEqual(900);
      expect(note.text, note.match).not.toMatch(/₹|\$\s*\d|\bRs\.?\s*\d/);
    }
  });

  it("USES THE COMPANY'S OWN LIST THE MOMENT THERE IS ONE, including an empty one", () => {
    /* A company that has deleted every entry has decided something, and
       restoring what shipped would be the CRM arguing with them. */
    expect(readFeatureNotes({ featureNotes: [] })).toEqual([]);
    expect(readFeatureNotes({ featureNotes: [{ id: "x", match: "Visio", text: "Diagramming." }] }))
      .toEqual([{ id: "x", match: "Visio", text: "Diagramming." }]);
  });

  it("falls back to what shipped when the setting is missing or nonsense", () => {
    expect(readFeatureNotes({}).length).toBe(DEFAULT_FEATURE_NOTES.length);
    expect(readFeatureNotes(null).length).toBe(DEFAULT_FEATURE_NOTES.length);
    expect(readFeatureNotes({ featureNotes: "nonsense" }).length).toBe(DEFAULT_FEATURE_NOTES.length);
  });
});
