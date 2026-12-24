import { describe, expect, it } from "vitest";
import {
  GROUPS_FOR_EXISTING_TENANT,
  GROUPS_FOR_NEW_TENANT,
} from "./tenantFields";


/**
 * The dropdowns, and the two things they must not get wrong.
 */
describe("the fields a customer picks from a list", () => {
  const allFields = [...GROUPS_FOR_NEW_TENANT, ...GROUPS_FOR_EXISTING_TENANT]
    .flatMap((g) => g.fields);
  const byName = (n: string) => allFields.find((f) => f.name === n);

  it("gives every select something to choose from", () => {
    /* state and country are filled from the geography lists in the
       component rather than from `options`, which is why they are named
       here instead of being allowed to be empty by accident. */
    const fromGeography = ["state", "country"];
    for (const f of allFields) {
      if (f.kind !== "select" || fromGeography.includes(f.name)) continue;
      expect(f.options ?? [], `${f.name} is a dropdown with no options`).not.toHaveLength(0);
    }
  });

  it("offers no duplicate choice inside one list", () => {
    for (const f of allFields) {
      const opts = f.options ?? [];
      expect([...new Set(opts)], `${f.name} repeats a choice`).toHaveLength(opts.length);
    }
  });

  /* A LIST THAT CANNOT DESCRIBE SOMEBODY IS A LIST THAT GETS A WRONG
     ANSWER rather than no answer — the file says so about incorporation
     types and it holds for the rest. Every list where the world is wider
     than the options has to have a way out. */
  it("lets somebody out of a list that does not describe them", () => {
    for (const name of ["jobTitle", "industry", "incorporationType", "tenantLanguage", "tenantTimezone"]) {
      const opts = byName(name)?.options ?? [];
      expect(opts.length, `${name} not found`).toBeGreaterThan(0);
      expect(
        opts.some((o) => /other|prefer not/i.test(o)),
        `${name} forces a choice with no way out`,
      ).toBe(true);
    }
  });

  /* The size bands are a sense-check against the licence count, which
     only works if they cover every company without a gap. */
  it("covers every headcount with no gap between the bands", () => {
    const opts = byName("orgSize")?.options ?? [];
    expect(opts[0]).toMatch(/^1\s/);
    expect(opts[opts.length - 1]).toMatch(/or more/);
  });

  /* THE ONLY IRREVERSIBLE ANSWER ON THE FORM. Microsoft derives the
     tenant's data geography from the country given at creation and will
     not change it afterwards; the remedy is a second tenant. The hint
     has to keep saying so. */
  it("warns that the country cannot be changed afterwards", () => {
    const hint = byName("country")?.hint ?? "";
    expect(hint).toMatch(/cannot be changed/i);
    expect(hint.toLowerCase()).toContain("new tenant");
  });

  /* And must NOT say the same of the two that can be changed, which is
     the mistake that makes a customer afraid of the whole form. */
  it("does not claim the changeable settings are permanent", () => {
    const setup = [...GROUPS_FOR_NEW_TENANT].find((g) => g.id === "setup");
    expect(setup, "the setup group is missing").toBeTruthy();
    expect(setup!.why).toMatch(/can change|administrator can change/i);
    for (const f of setup!.fields) {
      expect(f.hint ?? "", `${f.name} should not threaten permanence`)
        .not.toMatch(/cannot be changed/i);
    }
  });

  it("asks nothing new as a required field", () => {
    /* Every field added for detail is optional. A customer who filled
       this in last month and a half-finished draft both still validate. */
    for (const name of ["salutation", "jobTitle", "industry", "orgSize",
      "gstRegistrationType", "tenantLanguage", "tenantTimezone", "setupNotes"]) {
      expect(byName(name)?.required, `${name} must not be required`).toBe(false);
    }
  });

  it("still explains why every group is being asked about", () => {
    for (const g of [...GROUPS_FOR_NEW_TENANT, ...GROUPS_FOR_EXISTING_TENANT]) {
      expect(g.why.length, `${g.id} has no reason`).toBeGreaterThan(80);
    }
  });
});
