import { describe, expect, it, vi, beforeEach } from "vitest";

/* The placeholder session onSessionChange builds when Microsoft signed
   somebody in but the CRM could not work out who they are. */
const NOBODY = "00000000-0000-0000-0000-000000000000";

const asked: string[] = [];
const profileRow: { data: unknown; error: unknown } = { data: null, error: null };

vi.mock("./backend", () => ({
  getDb: () => ({
    from: (table: string) => {
      asked.push(table);
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => profileRow,
      };
      return q;
    },
    rpc: async () => ({ data: null, error: null }),
  }),
  getSupabase: () => ({ auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }),
  hasBackend: () => true,
  isOnAzure: () => true,
  apiBase: () => "/api",
  signInWithEntra: () => true,
  getRealtime: () => undefined,
  getFileStore: () => ({}),
  attachmentsOnAzure: () => true,
  getToken: () => async () => "",
  forgetBackend: () => {},
}));

vi.mock("./entraAuth", () => ({
  entraAccount: async () => null,
  entraSignIn: async () => {},
  entraSignOut: async () => {},
}));

const session = (id: string) => ({ user: { id, email: "someone@example.com" } }) as never;

describe("what the sign-in screen is told when it fails", () => {
  beforeEach(() => {
    asked.length = 0;
    profileRow.data = null;
    profileRow.error = null;
  });

  /* THE BUG THIS PINS. The two halves of sign-in both report failures into
     one slot. When the first half failed with a real reason from the
     server, the second half ran anyway against the placeholder id, found
     nothing it was ever going to find, and its blameless "Your profile
     could not be read." landed on top of the diagnosis. The screen then
     showed the one sentence that explains nothing — which is what was
     reported from production. */
  it("keeps the server's reason instead of replacing it with a generic one", async () => {
    const m = await import("./session");
    // The first half failed and recorded why.
    await m.loadProfile(session("11111111-1111-1111-1111-111111111111"));
    const real = m.lastAuthFailure();
    expect(real).toBeTruthy();

    // The second half runs against the placeholder. It must not speak.
    await m.loadProfile(session(NOBODY));
    expect(m.lastAuthFailure()).toBe(real);
  });

  /* There is no profile under the placeholder and there never will be, so
     asking is a round trip spent to learn nothing. */
  it("does not ask the database about the placeholder id", async () => {
    const m = await import("./session");
    asked.length = 0;
    const got = await m.loadProfile(session(NOBODY));
    expect(got).toBe(null);
    expect(asked).toEqual([]);
  });

  it("still reads a real person's profile", async () => {
    const m = await import("./session");
    profileRow.data = { id: "abc", name: "A Person", email: "a@b.com", role: "Admin" };
    const got = await m.loadProfile(session("abc"));
    expect(got?.role).toBe("Admin");
    expect(asked).toContain("profiles");
  });
});
