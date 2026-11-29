import { describe, expect, it, vi } from "vitest";
import {
  AuthRedirectError, authorizeUrl, challengeFor, exchangeCode, idClaims,
  needsRefresh, parseRedirect, randomString, refreshTokens, scopesFor,
  type NativeAuthConfig,
} from "./nativeAuth";

const CFG: NativeAuthConfig = {
  clientId: "11111111-2222-3333-4444-555555555555",
  tenantId: "66666666-7777-8888-9999-000000000000",
  apiScope: "api://techzoid-crm/.default",
  redirectUri: "com.techzoidtechnologies.crm://auth",
};

describe("PKCE", () => {
  /**
   * THE KNOWN ANSWER FROM THE SPEC, not one this code produced. RFC 7636
   * appendix B states both halves of the pair, so this checks the
   * implementation against the standard rather than against itself — a
   * test that hashes with the same code it is testing would pass just as
   * happily on SHA-1, or on base64 with padding left in, and Microsoft
   * would then refuse every sign-in for a reason nothing here could see.
   */
  it("MATCHES THE RFC 7636 TEST VECTOR", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(await challengeFor(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("produces URL-safe secrets with no padding", () => {
    for (let i = 0; i < 20; i++) {
      // base64url: the point is that it survives a query string untouched.
      expect(randomString()).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it("DOES NOT REPEAT ITSELF", () => {
    /* A verifier that repeats is a verifier an attacker has already seen.
       Twenty is enough to catch a constant or a seeded generator. */
    const seen = new Set(Array.from({ length: 20 }, () => randomString()));
    expect(seen.size).toBe(20);
  });
});

describe("the authorize URL", () => {
  const url = authorizeUrl(CFG, { challenge: "CHAL", state: "STATE" });
  const q = new URL(url).searchParams;

  it("goes to the company's own tenant", () => {
    expect(url.startsWith(`https://login.microsoftonline.com/${CFG.tenantId}/oauth2/v2.0/authorize?`)).toBe(true);
  });

  it("ASKS FOR S256 AND NEVER FOR PLAIN", () => {
    /* `plain` sends the verifier itself, which is the whole secret, and
       leaves PKCE doing nothing at all. */
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toBe("CHAL");
  });

  it("ASKS FOR offline_access, OR THE APP SIGNS ITSELF OUT AFTER AN HOUR", () => {
    expect(q.get("scope")).toContain("offline_access");
    expect(q.get("scope")).toContain(CFG.apiScope);
  });

  it("asks which account, so a shared phone does not file for the wrong person", () => {
    expect(q.get("prompt")).toBe("select_account");
  });

  it("comes back to the address the manifest registered", () => {
    expect(q.get("redirect_uri")).toBe("com.techzoidtechnologies.crm://auth");
  });
});

describe("reading the reply Android hands back", () => {
  const good = "com.techzoidtechnologies.crm://auth?code=THECODE&state=STATE";

  it("returns the code when the state matches", () => {
    expect(parseRedirect(good, "STATE")).toBe("THECODE");
  });

  it("REFUSES A CODE THAT CAME BACK WITH THE WRONG STATE", () => {
    /* Any app on the phone can fire an intent at our scheme. Without this
       the app would exchange a stranger's code and sign the user into a
       stranger's account. */
    expect(() => parseRedirect(good, "SOMETHING ELSE")).toThrow(AuthRedirectError);
  });

  it("REFUSES WHEN THERE IS NO STATE TO COMPARE", () => {
    /* THE CASE A PLAIN `state !== expected` LETS THROUGH. Comparing "" with
       "" succeeds, so a reply carrying no state, arriving when no sign-in
       is in progress, would be accepted and its code exchanged — which is
       the planted-intent attack the check exists to stop, arriving by the
       one route the obvious check does not cover.
       An earlier version of this test asserted only the two halves
       separately, and a mutation removing the empty guard passed it. */
    expect(() => parseRedirect("com.techzoidtechnologies.crm://auth?code=C", "")).toThrow(AuthRedirectError);
    /* And the two halves, which a reduced check does still catch. */
    expect(() => parseRedirect("com.techzoidtechnologies.crm://auth?code=C", "STATE")).toThrow(AuthRedirectError);
    expect(() => parseRedirect(good, "")).toThrow(AuthRedirectError);
  });

  it("reports what Microsoft said rather than that something failed", () => {
    expect(() =>
      parseRedirect(
        "com.techzoidtechnologies.crm://auth?error=access_denied&error_description=The+user+cancelled&state=STATE",
        "STATE",
      ),
    ).toThrow(/user cancelled/i);
  });

  it("refuses a reply with no code at all", () => {
    expect(() => parseRedirect("com.techzoidtechnologies.crm://auth?state=STATE", "STATE")).toThrow(AuthRedirectError);
  });
});

/** A fetch double that records the form it was posted. */
function tokenFetch(body: unknown, status = 200) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), form: new URLSearchParams(String(init?.body ?? "")) });
    return { status, json: async () => body } as Response;
  });
  /* Indexing the log returns `| undefined` under the project's strict
     settings, and a test that reads through a `!` stops failing when the
     call it was checking never happened. This says so instead. */
  const first = () => {
    const c = calls[0];
    if (!c) throw new Error("nothing was posted to the token endpoint");
    return c;
  };
  return { f: f as unknown as typeof fetch, calls, first };
}

describe("exchanging the code", () => {
  const ok = { access_token: "AT", refresh_token: "RT", id_token: "IT", expires_in: 3600 };

  it("sends the verifier and turns the reply into a token set", async () => {
    const { f, first } = tokenFetch(ok);
    const set = await exchangeCode(CFG, { code: "C", verifier: "V" }, f, 1_000_000);
    expect(first().url).toBe(`https://login.microsoftonline.com/${CFG.tenantId}/oauth2/v2.0/token`);
    expect(first().form.get("code_verifier")).toBe("V");
    expect(first().form.get("grant_type")).toBe("authorization_code");
    expect(set).toEqual({ accessToken: "AT", refreshToken: "RT", idToken: "IT", expiresAt: 1_000_000 + 3600_000 });
  });

  it("NEVER SENDS A CLIENT SECRET", async () => {
    /* This application is a public client: it ships to phones and anyone
       can unzip it. A secret in here would not be a secret, and PKCE is
       what replaces it. If one ever appears in this form, the secret is
       published with the APK. */
    const { f, calls } = tokenFetch(ok);
    await exchangeCode(CFG, { code: "C", verifier: "V" }, f);
    await refreshTokens(CFG, "RT", f);
    for (const call of calls) {
      expect(call.form.get("client_secret")).toBeNull();
      expect(String(call.form)).not.toMatch(/secret/i);
    }
  });

  it("SAYS WHAT MICROSOFT SAID, not just that it was a 400", async () => {
    /* Microsoft puts the real reason — expired code, unregistered
       redirect, consent needed — in the body of a 400. Reporting the
       status instead loses the one sentence that fixes the problem. */
    const { f } = tokenFetch(
      { error: "invalid_grant", error_description: "AADSTS70008: The provided authorization code has expired." },
      400,
    );
    await expect(exchangeCode(CFG, { code: "C", verifier: "V" }, f)).rejects.toThrow(/expired/);
  });

  it("treats an unreadable reply as a failure, not as an empty token", async () => {
    const f = vi.fn(async () => ({ status: 502, json: async () => { throw new Error("not json"); } } as unknown as Response));
    await expect(exchangeCode(CFG, { code: "C", verifier: "V" }, f as unknown as typeof fetch)).rejects.toThrow(/502/);
  });
});

describe("renewing", () => {
  it("uses the refresh grant", async () => {
    const { f, first } = tokenFetch({ access_token: "AT2", refresh_token: "RT2", expires_in: 100 });
    const set = await refreshTokens(CFG, "RT1", f, 5_000);
    expect(first().form.get("grant_type")).toBe("refresh_token");
    expect(first().form.get("refresh_token")).toBe("RT1");
    expect(set.expiresAt).toBe(5_000 + 100_000);
  });

  it("RENEWS BEFORE THE TOKEN DIES, NOT AFTER", () => {
    /* A token that passes this check still has to survive the flight. With
       no slack it arrives expired and the request fails for a reason the
       user cannot act on. */
    const now = 1_000_000;
    expect(needsRefresh({ expiresAt: now + 5 * 60_000 }, now)).toBe(false);
    expect(needsRefresh({ expiresAt: now + 30_000 }, now)).toBe(true);
    expect(needsRefresh({ expiresAt: now - 1 }, now)).toBe(true);
  });
});

describe("who is signed in", () => {
  it("reads the name and address out of the ID token", () => {
    const claims = { preferred_username: "abhinav@techzoidtechnologies.com", name: "Abhinav" };
    const b64 = btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(idClaims(`header.${b64}.signature`)).toEqual({
      email: "abhinav@techzoidtechnologies.com",
      name: "Abhinav",
    });
  });

  it("does not throw on a token it cannot read", () => {
    expect(idClaims("rubbish")).toEqual({ email: "", name: "" });
  });
});

describe("the scope string", () => {
  it("keeps the API scope first and adds only reserved scopes beside it", () => {
    /* Microsoft refuses to mix a /.default resource scope with another
       resource's scope. openid, profile, email and offline_access are
       reserved and are the exception, which is why only those appear. */
    expect(scopesFor("api://x/.default")).toBe("api://x/.default offline_access openid profile email");
  });
});
