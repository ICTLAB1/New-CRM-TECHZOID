/**
 * Where the company's website keeps the customer's account, from the website
 * address in the company settings.
 *
 * The CRM portal is a link out of an email, with no account behind it; the same
 * quotations are also in the customer's account on the website once they have
 * one. This is the pointer from here to there. Only an https address is used,
 * and only its origin: the setting is free text a person typed, and a link built
 * from it must not carry a path, a query or a script scheme.
 */
export function accountQuotesUrl(website: string | null | undefined): string | null {
  const raw = String(website ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:") return null;
    return `${url.origin}/account/quotes`;
  } catch {
    return null;
  }
}
