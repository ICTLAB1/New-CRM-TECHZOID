import { getSupabase } from "./supabase";
import { getDb, hasBackend, signInWithEntra } from "./backend";
import { entraAccount, entraSignIn, entraSignOut } from "./entraAuth";
import type { Session } from "@supabase/supabase-js";
import { isNetworkError, recall, remember } from "./offline";

/**
 * Who is signed in.
 *
 * The session comes from Supabase; the ROLE comes from the `profiles` table,
 * never from the client. A role read from anywhere else is a claim, not a
 * fact — and every policy in the database checks the table, so a client that
 * believed otherwise would simply get empty results.
 */

export interface SignedInUser {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Their own job title, for the signature on email they send. */
  designation?: string;
  /** Their own mobile. The company number in Settings stays the fallback. */
  phone?: string;
}

/** One definition of "is there a server behind this", used by the app to
 *  decide between the live workspace and the preview fixtures. */
export const isConfigured = hasBackend;

/** True when the sign-in screen should offer Microsoft rather than a password. */
export const usesMicrosoftSignIn = signInWithEntra;

/**
 * The signed-in person, in the shape the app has always read.
 *
 * WHY THIS IS NOT JUST THE MSAL ACCOUNT. Callers read `session.user.id` and
 * use it to ask the database questions — `companies.ts` looks up company
 * membership with it. That id has to be THIS CRM's, and Entra's object id
 * is not: the rows are owned by the id they have always been owned by, and
 * the API translates on the way in (see supabase/042_entra_identity.sql).
 *
 * So under Entra the object id is exchanged for the internal one here, the
 * same way the API does it — by asking the database, which is the only
 * place the mapping exists. A person who has signed in with Microsoft but
 * whose account is not linked gets null: signed in as far as Microsoft is
 * concerned, and not a user here, which is exactly what they are.
 */
let entraSessionCache: Session | null = null;

/**
 * Why the last sign-in attempt did not produce a usable profile.
 *
 * The server knows exactly what went wrong — "This Microsoft account is not
 * linked to a CRM user" is a different problem from a profile that cannot be
 * read — and the screen that greets the person was throwing that away and
 * asserting one cause of its own: no team record, ask an admin. When the
 * team record plainly exists, that sends the admin to a screen where the
 * person is already listed, and there is nowhere to go from there.
 */
let lastFailure = "";

/** The server's own reason for the last refused sign-in, if it gave one. */
export function lastAuthFailure(): string {
  return lastFailure;
}

const noteFailure = (err: unknown): void => {
  const message = String((err as { message?: string })?.message ?? err ?? "").trim();
  lastFailure = message;
};

async function entraSessionFor(): Promise<Session | null> {
  if (entraSessionCache) return entraSessionCache;
  const account = await entraAccount();
  if (!account) return null;
  /* A fresh attempt starts with no verdict against it. Without this the
     reason kept from a failure minutes ago would be shown beside a failure
     that happened for some other cause entirely. */
  lastFailure = "";

  /* ASK THE DATABASE WHO WE ARE, rather than matching ids here.
     This used to filter `profiles` on `entra_oid = account.id`, where
     account.id is what MSAL reports. That is the object id in the person's
     HOME tenant; the access token carries the one in the tenant they are a
     guest of, and that is what the API linked the profile with. For a
     member of the tenant they are the same value and it worked. For a B2B
     guest they are not, so the lookup found nothing and a perfectly good
     Microsoft sign-in ended on "your account isn't set up yet".
     `my_profile()` reads auth.uid(), which the API has already resolved. */
  let data: unknown = null;
  let error: unknown = null;
  try {
    ({ data, error } = await getDb().rpc("my_profile"));
  } catch (err) {
    error = err;
  }
  /* No connection: the person who signed in on this device last time,
     if it is the same Microsoft account. */
  if (error && isNetworkError(error)) {
    const last = recall<{ id: string; email: string; account: string }>("session");
    if (last && last.account === account.email) {
      entraSessionCache = { user: { id: last.id, email: last.email } } as unknown as Session;
      return entraSessionCache;
    }
  }
  let row = (Array.isArray(data) ? data[0] : data) as { id?: string; email?: string } | null;

  /* BELT AND BRACES. If the server does not offer my_profile (an API not yet
     redeployed answers "Unknown function"), look the profile up by the
     object id from the access token — the same id the API linked it with —
     so sign-in never depends on both halves being deployed in step. */
  if (error || !row?.id) {
    const { data: byOid } = await getDb()
      .from("profiles")
      .select("id, email")
      .eq("entra_oid", account.id)
      .maybeSingle();
    if (byOid) row = byOid as { id?: string; email?: string };
  }

  if (!row?.id) {
    /* If neither the RPC nor the fallback said anything, say what is
       actually known rather than leaving the screen with an empty quote. */
    noteFailure(error ?? "The CRM could not match this Microsoft account to a team member.");
    return null;
  }
  lastFailure = "";

  entraSessionCache = {
    user: { id: row.id, email: row.email || account.email },
  } as unknown as Session;
  remember("session", { id: row.id, email: row.email || account.email, account: account.email });
  return entraSessionCache;
}

export async function currentSession(): Promise<Session | null> {
  if (signInWithEntra()) return entraSessionFor();
  const { data } = await getSupabase().auth.getSession();
  return data.session ?? null;
}

/** No CRM user has this id: it exists only so the app can say "not linked". */
const NOBODY = "00000000-0000-0000-0000-000000000000";

export function onSessionChange(handler: (session: Session | null) => void): () => void {
  /* UNDER ENTRA, SUPABASE KNOWS NOTHING. Its auth listener only ever reports
     "signed out", which sent everybody straight back to the sign-in screen
     after a perfectly good Microsoft sign-in. Sign-in and sign-out both
     reload the page under Entra (they are full-page redirects), so one
     answer at start-up is the whole story. */
  if (signInWithEntra()) {
    let live = true;
    void (async () => {
      let session: Session | null = null;
      try {
        session = await entraSessionFor();
        if (!session) {
          /* Signed in with Microsoft but not a CRM user (or not linked).
             Say so, rather than showing the sign-in button again — which
             reads as "it didn't work" and invites the same loop. */
          const account = await entraAccount();
          if (account) {
            session = { user: { id: NOBODY, email: account.email } } as unknown as Session;
          }
        }
      } catch (err) {
        console.error("could not restore the Microsoft session:", err);
      }
      if (live) handler(session);
    })();
    return () => { live = false; };
  }
  const { data } = getSupabase().auth.onAuthStateChange((_event, session) => handler(session));
  return () => data.subscription.unsubscribe();
}

/**
 * The signed-in person's profile row.
 *
 * A sign-in with no profile row is a real state — the trigger that creates it
 * can fail, or an account can be made in the Supabase dashboard directly. It
 * returns null rather than inventing a role, and the caller says so.
 */
export async function loadProfile(session: Session): Promise<SignedInUser | null> {
  /* THE PLACEHOLDER IS NOT A PERSON. onSessionChange builds a session with
     this id when Microsoft signed somebody in but the CRM could not work
     out who they are, so that the screen can name them instead of showing
     the sign-in button again. There is no profile under it and there never
     will be: asking costs a round trip, and the empty answer used to
     overwrite the real reason sign-in failed. The reason is already
     recorded; leave it alone. */
  if (session.user.id === NOBODY) return null;
  let data: unknown = null;
  let error: unknown = null;
  try {
    ({ data, error } = await getDb()
      .from("profiles")
      .select("id, name, email, role, designation, phone")
      .eq("id", session.user.id)
      .maybeSingle());
  } catch (err) {
    error = err;
  }
  if (error && isNetworkError(error)) {
    /* Offline: the profile as it was last loaded on this device. */
    return recall<SignedInUser>("profile:" + session.user.id);
  }
  if (error || !data) {
    noteFailure(error ?? "Your profile could not be read.");
    return null;
  }
  const row = data as Record<string, unknown>;
  const user: SignedInUser = {
    id: row.id as string,
    name: (row.name as string) || (session.user.email ?? "").split("@")[0] || "You",
    email: (row.email as string) || session.user.email || "",
    role: (row.role as string) || "Sales",
    /* Their job title. Selected above but previously dropped here, which
       left every outgoing email with no title under the sender's name however
       carefully it had been set on their profile. */
    designation: (row.designation as string) || "",
    /* Their own mobile, so a customer replying to a quotation reaches the
       person who sent it rather than the switchboard. */
    phone: (row.phone as string) || "",
  };
  remember("profile:" + user.id, user);
  return user;
}

/** Start a Microsoft sign-in. Only meaningful when `VITE_AUTH=entra`. */
export async function signInWithMicrosoft(): Promise<void> {
  entraSessionCache = null;
  await entraSignIn();
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(readableAuthError(error.message));
}

export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await getSupabase().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: window.location.origin,
  });
  if (error) throw new Error(readableAuthError(error.message));
}

export async function signOut(): Promise<void> {
  if (signInWithEntra()) {
    entraSessionCache = null;
    await entraSignOut();
    return;
  }
  await getSupabase().auth.signOut();
}

/**
 * Supabase's auth messages are written for a developer.
 *
 * Deliberately vague about WHICH half was wrong: telling someone the email
 * exists but the password is wrong is how an attacker enumerates accounts.
 */
export function readableAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login")) return "That email and password don't match an account.";
  if (m.includes("email not confirmed")) return "That account hasn't been confirmed yet. Ask an admin to confirm it.";
  if (m.includes("rate") || m.includes("too many")) return "Too many attempts. Wait a minute and try again.";
  if (m.includes("network") || m.includes("fetch")) return "Couldn't reach the server. Check your connection.";
  return "Couldn't sign in. Try again, or ask an admin to reset your password.";
}

/**
 * Set your own job title and mobile number.
 *
 * WHY THIS IS NOT THE ADMIN ENDPOINT. Team management goes through
 * admin-users.mjs behind an Admin check, because handing out roles and
 * resetting passwords is an administrator's job. A job title is not: it is
 * the line under your own name at the foot of email you send, and the person
 * who knows it is you. Routing it through the admin function would mean every
 * salesperson had to ask somebody else to type their own title in.
 *
 * It is safe as a direct write because profiles_update_self_or_admin already
 * governs it: `using (auth.uid() = id or is_admin())` limits the row to your
 * own, and the `with check` clause refuses any change that would alter the
 * role of a non-admin. So the worst this can do is change your own details.
 * Proven against a real Postgres with that policy loaded: a Sales user's
 * update of their own phone succeeded, the same statement aimed at a
 * colleague's row changed nothing, and `set role = 'Admin'` on their own row
 * was rejected outright by the policy.
 */
export async function setMyDetails(patch: { designation?: string; phone?: string }): Promise<void> {
  const session = await currentSession();
  if (!session) throw new Error("You're signed out. Sign in again and retry.");

  /* Only what was passed, so saving a phone number does not blank a job
     title somebody set on another screen a moment ago. */
  const update: Record<string, string> = {};
  if (patch.designation !== undefined) update.designation = patch.designation.trim();
  if (patch.phone !== undefined) update.phone = patch.phone.trim();
  if (!Object.keys(update).length) return;

  const { error } = await getDb().from("profiles").update(update).eq("id", session.user.id);
  if (error) throw new Error("Couldn't save your details. Try again in a moment.");
}
