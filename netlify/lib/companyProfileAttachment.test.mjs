import { afterEach, describe, expect, it, vi } from "vitest";
import { companyProfileAttachment, MAX_TOTAL_BYTES } from "./companyProfileAttachment.mjs";

/**
 * The company profile that rides out with every quotation.
 *
 * ── WHAT THESE ARE REALLY ABOUT ──────────────────────────────────────
 *
 * Two rules, and the second is the one worth the file.
 *
 * The company is CHECKED. The browser names it and a browser can name any
 * company; without the membership test, somebody signed in to one business
 * could post another business's id and send that company's profile out
 * under their own mailbox.
 *
 * And nothing here may stop the quotation. A missing profile, an oversized
 * one, a row that will not parse, a database that is briefly unreachable —
 * every one of them has to come back as "no attachment", not as an error.
 * The quotation is the message the customer is waiting for; a marketing
 * PDF is not a reason for it to fail to leave.
 */

const b64 = (bytes) => "A".repeat(Math.ceil(bytes / 3) * 4);
const COMPANY = "11111111-1111-1111-1111-111111111111";
const USER = "22222222-2222-2222-2222-222222222222";

/** The slice of the Supabase client this uses, and nothing more. */
function adminWith({ member = true, profile = undefined, throwOn = null } = {}) {
  const seen = [];
  const build = (table) => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => {
        if (throwOn === table) throw new Error("connection reset");
        if (table === "company_members") return { data: member ? { user_id: USER } : null, error: null };
        return { data: profile ?? null, error: null };
      },
    };
    return q;
  };
  return { seen, from: (t) => { seen.push(t); return build(t); } };
}

const PDF = { file_name: "TechZoid-Company-Profile.pdf", mime: "application/pdf", content: b64(40_000) };

afterEach(() => vi.restoreAllMocks());

describe("when there is a profile and the sender belongs to the company", () => {
  it("HANDS BACK THE PDF, NAMED AS THE CUSTOMER WILL SEE IT", () => {
    /* `file_name` is deliberately not the storage key — see 059. */
    return expect(companyProfileAttachment(adminWith({ profile: PDF }), { companyId: COMPANY, userId: USER }))
      .resolves.toMatchObject({ name: "TechZoid-Company-Profile.pdf", mime: "application/pdf" });
  });

  it("carries the stored content type rather than assuming PDF", async () => {
    const odd = { ...PDF, mime: "application/octet-stream" };
    const out = await companyProfileAttachment(adminWith({ profile: odd }), { companyId: COMPANY, userId: USER });
    expect(out.mime).toBe("application/octet-stream");
  });

  it("falls back to PDF when the row has no type", async () => {
    const out = await companyProfileAttachment(
      adminWith({ profile: { ...PDF, mime: "" } }), { companyId: COMPANY, userId: USER },
    );
    expect(out.mime).toBe("application/pdf");
  });
});

describe("whose profile it is", () => {
  it("REFUSES A COMPANY THE SENDER IS NOT A MEMBER OF", async () => {
    /* The whole reason the id is not taken on trust. */
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const admin = adminWith({ member: false, profile: PDF });
    expect(await companyProfileAttachment(admin, { companyId: COMPANY, userId: USER })).toBeNull();
  });

  it("DOES NOT EVEN READ THE PROFILE OF ONE", async () => {
    /* Checked first, not filtered afterwards: a profile that was fetched
       has been through the logs and the process, which is most of what the
       check exists to prevent. */
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const admin = adminWith({ member: false, profile: PDF });
    await companyProfileAttachment(admin, { companyId: COMPANY, userId: USER });
    expect(admin.seen, "read company_profiles for a company it had no business reading")
      .not.toContain("company_profiles");
  });

  it("asks nothing at all without a company or a sender", async () => {
    const admin = adminWith({ profile: PDF });
    expect(await companyProfileAttachment(admin, { companyId: "", userId: USER })).toBeNull();
    expect(await companyProfileAttachment(admin, { companyId: COMPANY, userId: null })).toBeNull();
    expect(admin.seen).toEqual([]);
  });
});

describe("what must never stop the quotation", () => {
  it("NO PROFILE ON FILE", async () => {
    expect(await companyProfileAttachment(adminWith({ profile: null }), { companyId: COMPANY, userId: USER }))
      .toBeNull();
  });

  it("A PROFILE TOO BIG TO SEND", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const huge = { ...PDF, content: b64(MAX_TOTAL_BYTES + 100_000) };
    expect(await companyProfileAttachment(adminWith({ profile: huge }), { companyId: COMPANY, userId: USER }))
      .toBeNull();
  });

  it("A PROFILE THAT ONLY FITS WITHOUT THE QUOTATION", async () => {
    /* Each is under the cap on its own and the pair is not. Microsoft
       rejects the message, so the profile is what gives way. */
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const big = { ...PDF, content: b64(2 * 1024 * 1024) };
    const admin = () => adminWith({ profile: big });
    expect(await companyProfileAttachment(admin(), { companyId: COMPANY, userId: USER, usedBytes: 0 }))
      .not.toBeNull();
    expect(await companyProfileAttachment(admin(), { companyId: COMPANY, userId: USER, usedBytes: 2 * 1024 * 1024 }))
      .toBeNull();
  });

  it("A ROW THAT IS NOT VALID base64", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await companyProfileAttachment(
      adminWith({ profile: { ...PDF, content: "not base64 !!" } }), { companyId: COMPANY, userId: USER },
    )).toBeNull();
  });

  it("A DATABASE THAT THROWS", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const table of ["company_members", "company_profiles"]) {
      expect(
        await companyProfileAttachment(adminWith({ profile: PDF, throwOn: table }), { companyId: COMPANY, userId: USER }),
        table,
      ).toBeNull();
    }
  });
});
