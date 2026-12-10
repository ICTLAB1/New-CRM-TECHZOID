import { describe, expect, it } from "vitest";

import {
  ALL_FIELD_NAMES, COMPANY_GROUP, DOMAIN_GROUP, EXISTING_GROUP,
  groupsFor, missingFields,
} from "./tenantFields";
import {
  ONMICROSOFT_SUFFIX, choicesProblem, fullDomain, normalisePrefix,
  prefixIsUsable, prefixProblem, suggestPrefixes,
} from "./domainName";
import { looksLikeTenantId, tenantProblems, welcomeMail } from "./tenant";

describe("what the customer is asked, and why", () => {
  /* The reason is not decoration: this form asks a stranger for a tax
     registration number and a director's name, and one that explains
     nothing gets abandoned or guessed at. */
  it("gives every group a reason addressed to the customer", () => {
    for (const group of [...groupsFor(false), ...groupsFor(true)]) {
      expect(group.why.length, group.id).toBeGreaterThan(80);
      expect(group.why, group.id).toMatch(/\byou\b|\byour\b/i);
    }
  });

  it("says why the mobile number in particular matters", () => {
    const mobile = groupsFor(false)[1]?.fields.find((f) => f.name === "mobilePhone");
    expect(mobile?.hint).toMatch(/verification code/i);
  });

  /* The whole point of asking three times. */
  it("explains that the domain cannot be changed and is claimed worldwide", () => {
    expect(DOMAIN_GROUP.why).toMatch(/cannot be renamed or removed/i);
    expect(DOMAIN_GROUP.why).toMatch(/first-come-first-served|first come first served/i);
    expect(DOMAIN_GROUP.why).toMatch(/second/i);
  });

  it("asks for three choices, the first two of them required", () => {
    const names = DOMAIN_GROUP.fields.map((f) => f.name);
    expect(names).toEqual(["domain1", "domain2", "domain3"]);
    expect(DOMAIN_GROUP.fields.filter((f) => f.required)).toHaveLength(2);
  });

  /* Asking a company that has run Microsoft 365 for years to pick a new
     name is how you create them a second tenant, which is expensive. */
  it("has a path for a customer who already has a tenant", () => {
    expect(groupsFor(true)).toContain(EXISTING_GROUP);
    expect(groupsFor(true)).not.toContain(DOMAIN_GROUP);
    expect(groupsFor(false)).toContain(DOMAIN_GROUP);
    expect(groupsFor(true)[0]).toBe(COMPANY_GROUP);
  });

  it("tells the customer where to find their tenant ID", () => {
    expect(EXISTING_GROUP.why).toMatch(/admin cent|entra/i);
  });

  it("names what is still missing, by the label the customer saw", () => {
    expect(missingFields({}, false)).toContain("Company name");
    expect(missingFields({}, false)).toContain("First choice");
    expect(missingFields({}, true)).toContain("Domain you sign in with");
    expect(missingFields({}, true)).not.toContain("First choice");
  });

  it("counts a field of spaces as missing", () => {
    expect(missingFields({ companyName: "   " }, false)).toContain("Company name");
  });

  it("is satisfied once the required fields are there", () => {
    const answers: Record<string, string> = {};
    for (const g of groupsFor(false)) for (const f of g.fields) if (f.required) answers[f.name] = "x";
    expect(missingFields(answers, false)).toEqual([]);
  });

  it("lists every field name either path can produce, without repeats", () => {
    expect(new Set(ALL_FIELD_NAMES).size).toBe(ALL_FIELD_NAMES.length);
    expect(ALL_FIELD_NAMES).toContain("gstin");
    expect(ALL_FIELD_NAMES).toContain("domain1");
    expect(ALL_FIELD_NAMES).toContain("existingTenantId");
  });
});

describe("the .onmicrosoft.com name", () => {
  /* Somebody told to type a name before ".onmicrosoft.com" pastes the
     whole thing about a third of the time. */
  it("takes what a person actually types", () => {
    expect(normalisePrefix("Acme")).toBe("acme");
    expect(normalisePrefix("  ACME  ")).toBe("acme");
    expect(normalisePrefix("acme.onmicrosoft.com")).toBe("acme");
    expect(normalisePrefix("https://acme.onmicrosoft.com/")).toBe("acme");
    expect(normalisePrefix("admin@acme.onmicrosoft.com")).toBe("acme");
  });

  it("builds the full domain from whatever was typed", () => {
    expect(fullDomain("Acme.onmicrosoft.com")).toBe(`acme${ONMICROSOFT_SUFFIX}`);
  });

  it("refuses only what cannot be a name at all", () => {
    expect(prefixProblem("")).toMatch(/enter a name/i);
    expect(prefixProblem("acme corp")).toMatch(/letters, numbers and hyphens/i);
    expect(prefixProblem("acme_1")).toMatch(/letters, numbers and hyphens/i);
    expect(prefixProblem("-acme")).toMatch(/hyphen/i);
    expect(prefixProblem("acme-")).toMatch(/hyphen/i);
    expect(prefixProblem("a".repeat(64))).toMatch(/too long/i);
  });

  /* Microsoft does not publish the prefix rule, so guessing one and
     telling a customer their own company name is "invalid" is the worse
     failure. Whether the name is free is settled when we try to create
     the tenant — which is why the form asks for three. */
  it("accepts an ordinary name, a long one, a hyphenated one and digits", () => {
    for (const ok of ["acme", "acme-india", "acme2026", "360degreecloud", "a".repeat(63)]) {
      expect(prefixIsUsable(ok), ok).toBe(true);
    }
  });

  it("will not take the same name twice as two choices", () => {
    expect(choicesProblem(["acme", "acme"])).toMatch(/different from each other/i);
    expect(choicesProblem(["acme", "ACME.onmicrosoft.com"])).toMatch(/different/i);
    expect(choicesProblem(["acme"])).toMatch(/at least two/i);
    expect(choicesProblem(["acme", "acmeindia"])).toBeNull();
    expect(choicesProblem(["acme", "acmeindia", "acmegroup"])).toBeNull();
  });

  describe("suggestions from the company name", () => {
    it("offers three usable, different names", () => {
      const out = suggestPrefixes("Acme Industries Pvt Ltd");
      expect(out).toHaveLength(3);
      expect(new Set(out).size).toBe(3);
      for (const s of out) expect(prefixIsUsable(s), s).toBe(true);
      expect(out[0]).toBe("acme");
    });

    it("drops the company-type words from the first suggestion", () => {
      expect(suggestPrefixes("Lunarays Technologies Private Limited")[0]).toBe("lunarays");
    });

    /* "D K Computers" used to suggest "d", which is not a choice. */
    it("never suggests something too short to be a name", () => {
      for (const name of ["D K COMPUTERS", "NSIC,HO", "A B C Ltd", "360 Degree Cloud"]) {
        for (const s of suggestPrefixes(name)) expect(s.length, `${name} -> ${s}`).toBeGreaterThanOrEqual(3);
      }
    });

    it("gives nothing for a blank or punctuation-only name", () => {
      expect(suggestPrefixes("")).toEqual([]);
      expect(suggestPrefixes("   ")).toEqual([]);
      expect(suggestPrefixes("!!!")).toEqual([]);
    });
  });
});

describe("recording the tenant we created", () => {
  const good = {
    tenantId: "72f988bf-86f1-41af-91ab-2d7cd011db47",
    tenantDomain: "acme.onmicrosoft.com",
    adminUser: "admin@acme.onmicrosoft.com",
  };

  it("accepts a real tenant ID and nothing else", () => {
    expect(looksLikeTenantId(good.tenantId)).toBe(true);
    expect(looksLikeTenantId(good.tenantId.toUpperCase())).toBe(true);
    for (const bad of ["", "acme", "72f988bf86f141af91ab2d7cd011db47", "72f988bf-86f1-41af-91ab"]) {
      expect(looksLikeTenantId(bad), bad).toBe(false);
    }
  });

  it("is happy with a complete record", () => {
    expect(tenantProblems(good)).toEqual([]);
  });

  /* A mistyped tenant ID is worse than a blank one: it looks recorded,
     and is found to be wrong months later by somebody raising a case. */
  it("says what a tenant ID is when one is mistyped", () => {
    const [problem] = tenantProblems({ ...good, tenantId: "acme-tenant" });
    expect(problem?.field).toBe("tenantId");
    expect(problem?.message).toMatch(/GUID/);
  });

  it("wants a full sign-in name for the administrator", () => {
    expect(tenantProblems({ ...good, adminUser: "admin" })[0]?.message).toMatch(/@/);
    expect(tenantProblems({ ...good, adminUser: "" })[0]?.message).toMatch(/needed/);
  });
});

describe("the welcome mail", () => {
  const mail = welcomeMail({
    contactName: "Rajesh Kumar",
    companyName: "Acme Industries Pvt Ltd",
    tenant: {
      tenantId: "72f988bf-86f1-41af-91ab-2d7cd011db47",
      tenantDomain: "acme.onmicrosoft.com",
      adminUser: "admin@acme.onmicrosoft.com",
      orderRef: "TZ/QT/2026-27/0248",
    },
    password: "Correct-Horse-42",
    licences: ["Microsoft 365 Business Standard × 25"],
  });

  it("greets them by their first name and names their company", () => {
    expect(mail.body).toMatch(/^Dear Rajesh,/);
    expect(mail.body).toContain("Acme Industries Pvt Ltd");
    expect(mail.subject).toContain("Acme Industries Pvt Ltd");
  });

  it("carries everything needed to sign in", () => {
    const lines = mail.highlights.points.map((p) => `${p.title}: ${p.line}`).join("\n");
    expect(lines).toContain("admin@acme.onmicrosoft.com");
    expect(lines).toContain("Correct-Horse-42");
    expect(lines).toContain("72f988bf-86f1-41af-91ab-2d7cd011db47");
    expect(lines).toContain("acme.onmicrosoft.com");
    expect(lines).toContain("TZ/QT/2026-27/0248");
  });

  /* The only step that ends the window in which this CRM's copy of the
     password is live. It is asked for first, and in the body as well as
     in the button, because a styled table cell is a button in some mail
     clients and a plain link in the rest. */
  it("asks them to change the password before anything else", () => {
    expect(mail.body).toMatch(/change the password before you do anything else/i);
    expect(mail.callToAction.lines.join(" ")).toMatch(/set a new password/i);
  });

  it("says what the temporary password is for, not just what it is", () => {
    expect(mail.body).toMatch(/global\s*\n?\s*administrator|global administrator/i);
  });

  it("lists what was ordered when there is a list, and nothing when there is not", () => {
    expect(mail.body).toContain("Microsoft 365 Business Standard × 25");
    const bare = welcomeMail({
      contactName: "A", companyName: "B",
      tenant: { tenantId: "x", tenantDomain: "y", adminUser: "z" },
      password: "p",
    });
    expect(bare.body).not.toMatch(/What is on the tenant/);
  });

  it("falls back to a greeting that works when no name is known", () => {
    const anon = welcomeMail({
      contactName: "", companyName: "B",
      tenant: { tenantId: "x", tenantDomain: "y", adminUser: "z" },
      password: "p",
    });
    expect(anon.body).toMatch(/^Dear there,/);
  });

  it("points the button at the sign-in page, not the admin centre", () => {
    expect(mail.callToAction.href).toBe("https://portal.office.com");
    expect(mail.callToAction.lines.join(" ")).toContain("https://admin.microsoft.com");
  });
});
