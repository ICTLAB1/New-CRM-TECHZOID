/**
 * Which edition this build is.
 *
 * TechZoid's own CRM (the default) and the subscription edition sold to
 * other companies are built from the same code. `VITE_SAAS=on` at build
 * time makes the second: TechZoid's own artwork, seal, partner badges and
 * wording are never used as anyone else's default, sign-in asks for a
 * workspace code, and the subscription banner appears.
 *
 * A build-time constant, so the default build is byte-for-byte unaffected.
 */
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export const IS_SAAS: boolean = String(env.VITE_SAAS ?? "").trim().toLowerCase() === "on";

/** What the product calls itself on screens that are not one company's. */
export const PRODUCT_NAME: string =
  String(env.VITE_PRODUCT_NAME ?? "").trim() || (IS_SAAS ? "ZoidFlow" : "TechZoid CRM");

/** The subscription edition's tagline, shown on sign-in. */
export const PRODUCT_TAGLINE: string =
  String(env.VITE_PRODUCT_TAGLINE ?? "").trim() || (IS_SAAS ? "Where Business Flows Better." : "");

/** "you@company.com"-style placeholders instead of TechZoid's addresses. */
export const sampleEmail = (local: string, techzoid: string): string =>
  IS_SAAS ? `${local}@yourcompany.com` : techzoid;

/** TechZoid's short name in contract wording, made generic. */
export function neutralTerms(text: string): string {
  return text
    .replace(/\s*\("TechZoid",\s*/g, ' (')
    .replace(/\("TechZoid" or "Company"\)/g, '("Company")')
    .replace(/TechZoid's/g, "the Company's")
    .replace(/(^|[.:]\s+|\n)TechZoid\b/g, "$1The Company")
    .replace(/\bTechZoid\b/g, "the Company");
}
