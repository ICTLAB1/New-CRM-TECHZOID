import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";

/**
 * SEALING A CUSTOMER'S MICROSOFT ADMINISTRATOR PASSWORD.
 *
 * ── WHY THIS IS NOT pgcrypto ─────────────────────────────────────────
 *
 * The obvious way to encrypt a column in Postgres is pgcrypto with a key
 * in the database. That is filing, not encryption: whatever reads the
 * data can read the key, so a dump of the database is a dump of the
 * credentials, which is the exact thing worth preventing here. The key
 * lives in the API's environment instead, so the two have to be stolen
 * separately.
 *
 * ── IT FAILS CLOSED ──────────────────────────────────────────────────
 *
 * No key configured means `seal` THROWS. It does not fall back to
 * storing the password as it was typed, and it does not quietly skip
 * saving it: a credential written in the clear because an environment
 * variable was never set is the one outcome nobody would have chosen,
 * and it is the outcome a helpful fallback produces.
 *
 * ── AES-256-GCM, AND WHAT THE TAG IS FOR ─────────────────────────────
 *
 * GCM authenticates as well as encrypts, so a ciphertext altered in the
 * database fails to open rather than opening as something else. The
 * customer's row id goes in as additional authenticated data, which
 * means a sealed password cannot be copied from one customer's row to
 * another's and still open — a database-level attacker who cannot read
 * the key could otherwise move a credential onto a customer they are
 * allowed to see.
 */

const ENV_KEY = "TENANT_SECRET_KEY";
const VERSION = "v1";

/**
 * The key, as 32 bytes.
 *
 * Accepts either 64 hex characters or a base64 32-byte value, because
 * both are what a person gets from `openssl rand`. Anything else is a
 * configuration mistake and says so, rather than being hashed into
 * something that works and is weak.
 */
function keyBytes() {
  const raw = String(process.env[ENV_KEY] ?? "").trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  const b64 = Buffer.from(raw, "base64");
  if (b64.length === 32) return b64;
  throw new Error(
    `${ENV_KEY} must be 32 bytes — 64 hex characters, or base64 of 32 bytes. `
    + "Generate one with: openssl rand -hex 32",
  );
}

/** Whether a password can be stored at all. The panel asks before offering. */
export const sealingAvailable = () => {
  try {
    return keyBytes() !== null;
  } catch {
    return false;
  }
};

/**
 * A fingerprint of the key in use, so a record sealed under an old key
 * can be told apart from a corrupt one.
 *
 * Eight hex characters of a hash of the key — enough to compare, far too
 * little to attack. Without it, rotating the key turns every stored
 * password into "could not decrypt" with no way to say why.
 */
function keyId(key) {
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

/**
 * Seal a password for one tenant row.
 *
 * `aad` must be a value that identifies where this ciphertext belongs —
 * the customer id. The same value has to be passed to `open`.
 */
export function seal(plaintext, aad) {
  const key = keyBytes();
  if (!key) {
    throw new Error(
      `${ENV_KEY} is not configured, so a password cannot be stored. `
      + "Set it on the API before recording tenant credentials.",
    );
  }
  const value = String(plaintext ?? "");
  if (!value) throw new Error("There is no password to store.");

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(String(aad ?? ""), "utf8"));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [VERSION, keyId(key), iv.toString("base64"), tag.toString("base64"), body.toString("base64")]
    .join(".");
}

/**
 * Open one back. Throws if the key is wrong, the row is wrong, or the
 * ciphertext has been altered — never returns something plausible.
 */
export function open(sealed, aad) {
  const key = keyBytes();
  if (!key) throw new Error(`${ENV_KEY} is not configured, so stored passwords cannot be read.`);

  const parts = String(sealed ?? "").split(".");
  if (parts.length !== 5 || parts[0] !== VERSION) {
    throw new Error("That stored password is not in a form this version understands.");
  }
  const [, id, iv, tag, body] = parts;
  if (id !== keyId(key)) {
    throw new Error(
      `That password was sealed with a different ${ENV_KEY}. If the key was `
      + "rotated, the old one is needed to read it — the record will have to be "
      + "re-entered otherwise.",
    );
  }

  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAAD(Buffer.from(String(aad ?? ""), "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
