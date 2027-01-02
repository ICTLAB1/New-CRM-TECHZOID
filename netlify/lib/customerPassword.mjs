import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

/**
 * Hashing and checking a customer's portal password.
 *
 * ── scrypt, FROM NODE'S OWN CRYPTO ───────────────────────────────────
 *
 * No dependency. bcrypt and argon2 are both fine choices and both are
 * native modules that have to compile, which on this deployment means a
 * build step that can fail on a platform nobody tested. scrypt is in the
 * standard library, is memory-hard — the property that matters against
 * someone with a rack of GPUs — and is what the people who wrote the
 * library recommend for exactly this.
 *
 * NOT SHA-256. portalToken.mjs hashes with plain SHA-256 and explains
 * why that is right THERE: its input is 16 bytes from a CSPRNG and
 * there is no dictionary for it. A password is the opposite — somebody
 * chose it, it is probably in a word list, and the entire job of the
 * hash is to make each guess expensive. Using the token's approach here
 * would be the classic mistake.
 *
 * ── THE PARAMETERS TRAVEL WITH THE HASH ──────────────────────────────
 *
 * Stored as "scrypt$N$r$p$salt$key", all base64. A cost raised in two
 * years' time does not invalidate a single existing password: the check
 * reads the cost out of the stored string, verifies against it, and
 * reports that the row wants rehashing. Baking the cost into this file
 * instead would mean every stored hash silently becoming unverifiable
 * the day somebody edited a constant.
 *
 * ── WHAT THIS MODULE WILL NOT DO ─────────────────────────────────────
 *
 * There is no function here that returns a password. There cannot be —
 * the hash is one-way, which is the point. An admin resets a password;
 * nobody, including an admin, including this code, can read one.
 */

/* CPU/memory cost. 2^15 is about 32 MB and a few tens of milliseconds
   per hash on the hardware this runs on — slow enough to make a guess
   expensive, fast enough that a customer signing in does not notice.
   Raise it freely: see the note above on why that is safe. */
const N = 32768;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;

/** Below this a password is not worth hashing. */
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 200;

/**
 * Turn a password into something storable.
 *
 * @returns the encoded hash, never the password
 */
export async function hashPassword(password) {
  const pw = String(password ?? "");
  if (pw.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`);
  if (pw.length > MAX_PASSWORD) throw new Error(`Password must be under ${MAX_PASSWORD} characters.`);

  const salt = randomBytes(SALT_LEN);
  /* maxmem must be raised with N: the default 32 MB is exactly the
     boundary at 2^15 and the call fails with ERR_CRYPTO_INVALID_SCRYPT_PARAMS
     rather than running slowly, which is a confusing way to find out. */
  const key = await scryptAsync(pw, salt, KEY_LEN, { N, r: R, p: P, maxmem: 256 * 1024 * 1024 });

  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

/**
 * Does this password match that hash?
 *
 * @returns `{ ok, needsRehash }` — never throws on a bad password or a
 *   malformed hash, because a caller that has to tell "wrong password"
 *   apart from "corrupt row" in a catch block will get it wrong.
 */
export async function verifyPassword(password, stored) {
  const pw = String(password ?? "");
  const parts = String(stored ?? "").split("$");

  if (parts.length !== 6 || parts[0] !== "scrypt") return { ok: false, needsRehash: false };

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) {
    return { ok: false, needsRehash: false };
  }
  /* A stored cost far above what we would ever set is a row somebody
     tampered with, and honouring it would be a way to make the server
     spend a gigabyte on one login attempt. */
  if (n > 1048576 || r > 32 || p > 16) return { ok: false, needsRehash: false };

  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], "base64");
    expected = Buffer.from(parts[5], "base64");
  } catch {
    return { ok: false, needsRehash: false };
  }
  if (!salt.length || !expected.length) return { ok: false, needsRehash: false };

  let actual;
  try {
    actual = await scryptAsync(pw, salt, expected.length, { N: n, r, p, maxmem: 256 * 1024 * 1024 });
  } catch {
    return { ok: false, needsRehash: false };
  }

  /* CONSTANT TIME. A plain === returns as soon as two bytes differ, and
     the time it took says how many leading bytes were right — which is
     enough, over enough attempts, to reconstruct the hash a byte at a
     time. timingSafeEqual compares every byte whatever it finds.
     It throws on a length mismatch, hence the guard. */
  const ok = actual.length === expected.length && timingSafeEqual(actual, expected);

  return { ok, needsRehash: ok && (n !== N || r !== R || p !== P) };
}

/**
 * A password an admin can read out over the phone.
 *
 * NO AMBIGUOUS CHARACTERS. 0/O, 1/l/I and similar are left out: this
 * password will be dictated down a phone line or copied off a screen,
 * and a customer who cannot tell a one from an ell will be locked out
 * by a font rather than by a mistake.
 *
 * Drawn from randomBytes with rejection sampling rather than a modulo,
 * which would quietly favour the first few characters of the alphabet.
 */
const SAFE = "abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789";

export function suggestPassword(length = 14) {
  const want = Math.max(MIN_PASSWORD, Math.min(64, Math.floor(length) || 14));
  /* The largest multiple of the alphabet that fits in a byte; anything
     at or above it is drawn again rather than folded back in. */
  const limit = Math.floor(256 / SAFE.length) * SAFE.length;

  let out = "";
  while (out.length < want) {
    for (const byte of randomBytes(want * 2)) {
      if (byte >= limit) continue;
      out += SAFE[byte % SAFE.length];
      if (out.length === want) break;
    }
  }
  return out;
}

/**
 * Tidy a user id into its stored form.
 *
 * Lowercased and trimmed, so "Meridian " and "meridian" are one account
 * rather than two — the database CHECK enforces the same shape, so a
 * caller that skips this gets a constraint violation instead of a
 * duplicate.
 */
export function normaliseUserId(value) {
  return String(value ?? "").trim().toLowerCase();
}

/** Is this a user id somebody could actually be given? */
export function userIdProblem(value) {
  const id = normaliseUserId(value);
  if (id.length < 3) return "A user ID needs at least 3 characters.";
  if (id.length > 64) return "A user ID must be under 64 characters.";
  /* Letters, digits, dot, dash, underscore and @, so an email address
     works as a user id for the customers who would rather use one. No
     spaces: a trailing space somebody cannot see is a support call. */
  if (!/^[a-z0-9._@-]+$/.test(id)) {
    return "A user ID can use letters, numbers, dots, dashes, underscores and @ only.";
  }
  return "";
}
