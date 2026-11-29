import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Preferences } from "@capacitor/preferences";
import {
  AuthRedirectError, authorizeUrl, challengeFor, exchangeCode, idClaims,
  needsRefresh, objectIdOf, parseRedirect, randomString, refreshTokens,
  type NativeAuthConfig, type TokenSet,
} from "./nativeAuth";

/**
 * Holding a Microsoft session inside the Android application.
 *
 * nativeAuth.ts is the arithmetic — hashes, URLs, form posts, all pure and
 * all tested. This file is the part that has to touch the phone: open the
 * browser, wait for Android to hand the reply back, and keep the tokens
 * somewhere they survive the app being closed. It is deliberately thin,
 * because none of it can be exercised without a device and the less that
 * is true of, the better.
 */

export function nativeConfig(env = import.meta.env): NativeAuthConfig | null {
  const clientId = String(env.VITE_ENTRA_CLIENT_ID ?? "").trim();
  const tenantId = String(env.VITE_ENTRA_TENANT_ID ?? "").trim();
  const apiScope = String(env.VITE_ENTRA_API_SCOPE ?? "").trim();
  if (!clientId || !tenantId || !apiScope) return null;
  /* Must agree with the intent-filter in AndroidManifest.xml and with the
     redirect registered in Entra. Three places, one string; when sign-in
     fails with AADSTS50011 it is because one of them was changed alone. */
  return { clientId, tenantId, apiScope, redirectUri: "com.techzoidtechnologies.crm://auth" };
}

/**
 * WHERE THE TOKENS LIVE. Capacitor Preferences, which on Android is
 * SharedPreferences: a file inside the app's own sandbox that no other
 * installed application can read.
 *
 * NOT localStorage, which is the WebView's and is cleared by "clear cache"
 * and by Android reclaiming space — signing the user out at random.
 *
 * WORTH KNOWING: SharedPreferences is private but NOT encrypted, so it is
 * readable on a rooted or unlocked-bootloader device by someone holding
 * the handset. EncryptedSharedPreferences, through one of the secure
 * storage plugins, would put it behind the hardware keystore. That is the
 * next thing to do here if these phones ever leave the office with
 * anything more sensitive on them; it is noted rather than quietly
 * assumed adequate.
 */
const TOKENS = "entra.tokens";
const PENDING = "entra.pending";

async function readTokens(): Promise<TokenSet | null> {
  try {
    const { value } = await Preferences.get({ key: TOKENS });
    return value ? (JSON.parse(value) as TokenSet) : null;
  } catch {
    return null;
  }
}

async function writeTokens(set: TokenSet | null): Promise<void> {
  try {
    if (set) await Preferences.set({ key: TOKENS, value: JSON.stringify(set) });
    else await Preferences.remove({ key: TOKENS });
  } catch { /* storage unavailable: the session simply will not persist */ }
}

/**
 * Begin a sign-in and resolve when it has finished.
 *
 * THE VERIFIER IS WRITTEN DOWN BEFORE THE BROWSER OPENS, because Android
 * is entitled to destroy this app while Chrome is in front of it — a
 * low-memory phone does exactly that — and the verifier has to be there
 * when the user comes back or the code cannot be exchanged for anything.
 */
export async function nativeSignIn(): Promise<void> {
  const cfg = nativeConfig();
  if (!cfg) throw new Error("Microsoft sign-in is not configured.");

  const verifier = randomString();
  const state = randomString(16);
  await Preferences.set({ key: PENDING, value: JSON.stringify({ verifier, state }) });

  const url = authorizeUrl(cfg, { challenge: await challengeFor(verifier), state });

  const done = waitForRedirect(cfg);
  await Browser.open({ url });
  await done;
}

/**
 * Wait for Android to hand back the address Chrome redirected to.
 *
 * Two ways out, and both must be handled or the sign-in button hangs for
 * ever: the redirect arrives, or the user presses back and closes the tab
 * having decided against it.
 */
function waitForRedirect(cfg: NativeAuthConfig): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      void urlSub.then((s) => s.remove());
      void closeSub.then((s) => s.remove());
      fn();
    };

    const urlSub = App.addListener("appUrlOpen", (event) => {
      if (!String(event.url ?? "").startsWith(cfg.redirectUri)) return;
      finish(() => {
        void Browser.close().catch(() => { /* already gone */ });
        completeSignIn(cfg, String(event.url)).then(resolve, reject);
      });
    });

    const closeSub = Browser.addListener("browserFinished", () => {
      /* Chrome closed with no redirect: the user changed their mind. Not an
         error to shout about, but the promise must not hang. */
      finish(() => reject(new AuthRedirectError("Sign-in was cancelled.")));
    });
  });
}

async function completeSignIn(cfg: NativeAuthConfig, url: string): Promise<void> {
  const { value } = await Preferences.get({ key: PENDING });
  const pending = value ? (JSON.parse(value) as { verifier: string; state: string }) : null;
  /* Used once. Clearing it before the exchange means a second intent
     carrying the same state finds nothing waiting for it. */
  await Preferences.remove({ key: PENDING });
  if (!pending) throw new AuthRedirectError("No sign-in was in progress.");

  const code = parseRedirect(url, pending.state);
  await writeTokens(await exchangeCode(cfg, { code, verifier: pending.verifier }));
}

/**
 * The access token, renewed if it is about to die.
 *
 * ONE RENEWAL AT A TIME. Every query asks for a token, so a screen opening
 * with eight of them would otherwise fire eight refreshes at Microsoft
 * with the same refresh token — and Entra may rotate it, which makes the
 * other seven invalid and signs the user out for being busy.
 */
let renewing: Promise<TokenSet | null> | null = null;

export async function nativeToken(): Promise<string | null> {
  const cfg = nativeConfig();
  if (!cfg) return null;

  const set = await readTokens();
  if (!set) return null;
  if (!needsRefresh(set)) return set.accessToken;
  if (!set.refreshToken) return null;

  renewing ??= (async () => {
    try {
      const fresh = await refreshTokens(cfg, set.refreshToken);
      /* Entra may or may not rotate the refresh token. When it does not,
         the reply carries none and the old one stays valid — dropping it
         would sign the user out at the next renewal. */
      if (!fresh.refreshToken) fresh.refreshToken = set.refreshToken;
      await writeTokens(fresh);
      return fresh;
    } catch {
      /* Revoked, expired, or the password changed. Signed out is the
         honest answer; the app sends them to the sign-in screen. */
      await writeTokens(null);
      return null;
    } finally {
      renewing = null;
    }
  })();

  return (await renewing)?.accessToken ?? null;
}

/** Who is signed in, in the shape entraAccount() returns. */
export async function nativeAccount(): Promise<{ id: string; email: string; name: string } | null> {
  const set = await readTokens();
  if (!set) return null;
  const { email, name } = idClaims(set.idToken);
  /* The object id as the API will see it — out of the ACCESS token, which
     is the one the API reads, not the id token. */
  return { id: objectIdOf(await nativeToken()), email, name };
}

export async function nativeSignOut(): Promise<void> {
  await writeTokens(null);
  try { await Preferences.remove({ key: PENDING }); } catch { /* nothing to clear */ }
}
