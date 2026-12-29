import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * One profile per arm, and no borrowing between them.
 *
 * The quotation to Elmar Marine Engineering LLC carried the Indian
 * company's profile. company_profiles was keyed on company_id alone, so
 * a company could hold exactly one — and TechZoid trades as two legal
 * persons, with two registrations and two addresses.
 *
 * These are source checks rather than mounted tests because the queries
 * here are Supabase builder chains: what matters is that each one
 * filters by arm and that the conflict target matches the new key, and
 * both are visible in the text. A stubbed client would only prove the
 * stub was written to agree with the code.
 */

const src = readFileSync(new URL("./companyProfile.ts", import.meta.url), "utf8");
const screen = readFileSync(
  new URL("../features/profile/ProfileMailerScreen.tsx", import.meta.url), "utf8",
);
/* Comments say the right thing everywhere and prove nothing. */
const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

describe("every read asks for one arm", () => {
  it("filters both reads by arm", () => {
    expect(code.match(/\.eq\("arm", arm\)/g) ?? []).toHaveLength(2);
  });

  /* THE GUARD. A query filtered by arm with an unfiltered one behind it
     is not filtered at all, and the unfiltered one would hand a UAE
     customer the Indian profile — the original bug, restored. */
  it("has no unfiltered read left to fall back to", () => {
    const reads = code.match(/from\("company_profiles"\)[\s\S]*?maybeSingle\(\)/g) ?? [];
    expect(reads).toHaveLength(2);
    for (const r of reads) expect(r).toContain('.eq("arm", arm)');
  });
});

describe("the upload replaces its own arm's profile only", () => {
  /* With company_id alone as the conflict target, uploading the UAE
     profile would overwrite the Indian one and leave the company with a
     single profile again — under whichever name went up last. */
  it("conflicts on the whole key", () => {
    expect(code).toContain('onConflict: "company_id,arm"');
    expect(code).not.toContain('onConflict: "company_id"');
  });

  it("writes the arm onto the row", () => {
    const i = code.indexOf("upsert({");
    expect(code.slice(i, i + 300)).toMatch(/\n\s*arm,/);
  });
});

describe("the arm reaches every call that takes one", () => {
  it("defaults to the main company, so nothing else changes", () => {
    expect(code).toMatch(/loadProfileInfo\(\s*\n?\s*company: string, arm = "default"/);
    expect(code).toMatch(/loadProfileFile\(\s*\n?\s*company: string, arm = "default"/);
    expect(code).toMatch(/arm = "default",\s*\n\): Promise<ProfileInfo>/);
  });

  it("is passed from the screen on load, upload and download", () => {
    expect(screen).toContain("loadProfileInfo(companyId, arm)");
    expect(screen).toContain("saveProfile(companyId, file, user.id, arm)");
    expect(screen).toContain("loadProfileFile(companyId, arm)");
  });

  /* Switching arms has to re-read, or the screen keeps showing the
     profile for the arm that is no longer selected — and the next
     upload would replace the one on screen while the row it wrote
     belonged to the other. */
  it("re-reads when the arm is switched", () => {
    expect(screen).toContain("}, [companyId, arm]);");
  });
});
