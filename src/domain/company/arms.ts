import { UAE_LOGO } from "../../assets/uaeLogo";
/**
 * WHICH COMPANY IS SELLING — the Indian one or the UAE one.
 *
 * ── THE BUG THIS EXISTS FOR ──────────────────────────────────────────
 *
 * "to UAE customers quote, it is sending indian company details and
 * name". A quotation went to Elmar Marine Engineering LLC in Dubai from
 * a techzoid.ae mailbox, with TechZoid Technologies Private Limited on
 * the letterhead and the Indian company profile attached.
 *
 * The branch rule in domain/customers/branchSender.ts already routed the
 * MAILBOX correctly — that is why it came from the right address. But a
 * Branch carries only { country, domain, people }: a mail domain and who
 * works there. It has never carried an identity. The letterhead came
 * from settings.company and the PDF header from the same place, and
 * there is only one of those, so every document in the system has
 * always been signed by the Indian company whatever the mailbox said.
 *
 * Half the routing landed and the identity half was never built. This is
 * the identity half.
 *
 * ── THESE ARE TWO COMPANIES, NOT TWO ADDRESSES ───────────────────────
 *
 * TechZoid Technologies - F.Z.E is a separate legal person incorporated
 * in Ajman Free Zone, not a branch office of the Indian company. It has
 * its own registration, its own licence, its own currency and its own
 * tax position. A document it issues must not mention the Indian company
 * at all — not its name, not its GSTIN, not its PAN, not its bank.
 *
 * `settings.uaeOffice` already existed and prints a SECOND address block
 * beneath the Indian one. That is a different thing and stays as it is:
 * it says "we also have an office there". It cannot be reused as the
 * identity, because an identity replaces rather than supplements.
 *
 * ── WHERE THE FACTS BELOW CAME FROM ──────────────────────────────────
 *
 * Every value is transcribed from a certificate, and each one says which.
 * NOTHING HERE IS INFERRED. A fabricated registration number on a
 * customer document is worse than the wrong company name, because the
 * wrong name is obvious to the reader and an invented number is not.
 *
 * Settings override all of it — see `armFor`. These are what the papers
 * say, not a decision the code is making.
 */

export type TaxKind = "gst" | "vat" | "none";

export interface Arm {
  /** The id this arm is referred to by, in settings and in tests. */
  id: string;
  /** The country whose customers it serves, as customers store it. */
  country: string;
  /** What goes on the letterhead, exactly as incorporated. */
  legalName: string;
  /** The same in Arabic, where the papers give one. */
  legalNameAr: string;
  /** "Free Zone Establishment — Limited Liability", or empty. */
  legalForm: string;
  addressLines: string[];
  phone: string;
  email: string;
  website: string;
  /**
   * Registration lines for the letterhead, already labelled.
   * Printed verbatim, so the LABEL is part of the data: "Licence No."
   * and "TRN" mean different things to a reader and to an auditor.
   */
  registration: string[];
  /** The currency its documents are raised in. */
  currency: string;
  /**
   * What tax its invoices carry.
   *
   * "none" IS A REAL ANSWER AND IT IS THE DEFAULT HERE. See the note on
   * UAE_ARM: being registered for Corporate Tax is not being registered
   * for VAT, and only the latter may charge 5% or print a TRN.
   */
  tax: { kind: TaxKind; label: string; rate: number };
  /**
   * The arm's own wordmark.
   *
   * NEVER INHERITED FROM THE GROUP. The Indian mark reads "TECHNOLOGIES
   * PRIVATE LIMITED" and the UAE one reads "TECHNOLOGIES F.Z.E", so a
   * UAE document carrying the Indian artwork names a company that is
   * not the one quoting — in a form nobody reads as text, and therefore
   * nobody proof-reads. The letterhead text was fixed weeks before this
   * was, for exactly that reason.
   *
   * TWO FORMS, because the two places that show it cannot read the
   * same one: `logo` is the bytes, for the PDF, where jsPDF cannot
   * fetch a URL; `logoPath` is the hosted copy, for email, where
   * clients block data: images outright.
   */
  logo: { src: string; w: number; h: number } | null;
  logoPath: string;
}

/**
 * The Indian company. Empty rather than hardcoded: these details have
 * lived in settings.company since the beginning and are edited on the
 * Company screen. Repeating them here would create a second truth.
 */
export const INDIA_ARM_ID = "india";

/**
 * TechZoid Technologies - F.Z.E, Ajman Free Zone.
 *
 * ── THE VAT TRAP, WHICH IS THE WHOLE REASON tax IS "none" ────────────
 *
 * The Corporate Tax Registration Certificate gives Tax Registration
 * Number 105122230300001. It is tempting to print that on an invoice as
 * "TRN" and charge 5%. THAT WOULD BE WRONG, and wrong in the direction
 * that costs money rather than embarrassment.
 *
 * The certificate is issued under Federal Decree-Law No. 47 of 2022, on
 * the Taxation of Corporations and Businesses: a tax on PROFITS, filed
 * annually. VAT is a different registration under Federal Decree-Law
 * No. 8 of 2017, with its own number, and it is the VAT number that goes
 * on a tax invoice and the VAT registration that permits charging 5%.
 *
 * No VAT certificate was among the papers supplied. So this arm charges
 * nothing and prints no TRN, which is the correct behaviour for a
 * company that is not VAT registered. Charging VAT without being
 * registered is collecting a tax you have no authority to collect;
 * printing a Corporate Tax number in a field a customer reads as a VAT
 * number misrepresents the registration to them and to the FTA.
 *
 * When the VAT registration is confirmed, the change is `tax` to
 * { kind: "vat", label: "VAT", rate: 5 } and a "TRN <number>" line in
 * `registration` — in Settings, not here.
 */
export const UAE_ARM: Arm = {
  id: "uae",
  country: "United Arab Emirates",
  /* Certificate of Incorporation, Free Zones Authority, Ajman; and the
     Corporate Tax certificate, which spells it identically. */
  legalName: "TECHZOID TECHNOLOGIES - F.Z.E",
  legalNameAr: "تيكزويد تكنولوجيز - م.م.ح",
  /* Commercial Registry, "Legal Form". */
  legalForm: "Free Zone Establishment — Limited Liability",
  /* Corporate Tax certificate, "Registered Address". The certificate
     repeats "Ajman Free Zone C1 Building" and "Ajman" twice; printed
     once each, because an address that stutters reads as a mistake. */
  addressLines: [
    "Office C1 - 1F - SF2571",
    "Ajman Free Zone C1 Building",
    "Ajman, United Arab Emirates",
  ],
  /* Corporate Tax certificate, "Contact Number". */
  phone: "+971 58 939 7239",
  /* NOT in any certificate. Settings supply these. */
  email: "",
  website: "",
  /* Commercial Registry: Registration Number 42287, Ajman Free Zone.
     The Corporate Tax certificate lists the same number as the licence
     number under its licensing authority, so the two agree.
     DELIBERATELY NOT HERE: the Corporate Tax number. See above. */
  registration: ["Licence No. 42287 · Ajman Free Zone"],
  /* Commercial Registry, "Main Currency of Company Capital". */
  currency: "AED",
  tax: { kind: "none", label: "", rate: 0 },
  /* The supplied F.Z.E wordmark. Two forms because the two places that
     show it cannot read the same one: jsPDF needs bytes, mail clients
     block them. */
  logo: { src: UAE_LOGO.src, w: UAE_LOGO.w, h: UAE_LOGO.h },
  logoPath: "/brand/company-logo-uae.png",
};

const lower = (s: unknown) => String(s ?? "").trim().toLowerCase();

/**
 * Which arm issues a document for a customer in this country.
 *
 * Returns null for India and for anywhere with no arm of its own, which
 * means "the default company in settings" — the caller keeps doing what
 * it already did. Only a country with its own company diverts.
 */
export function armFor(
  country: string,
  overrides: Partial<Arm> | null | undefined = null,
): Arm | null {
  if (lower(country) !== lower(UAE_ARM.country)) return null;
  if (!overrides) return UAE_ARM;

  /* Settings win field by field, so filling in the email address does
     not blank the registration lines. An empty string in settings is
     "not set" rather than "set to nothing": clearing the legal name on
     the Company screen must not silently drop a document's letterhead to
     blank, and nobody clears a legal name on purpose. */
  const pick = <K extends keyof Arm>(key: K): Arm[K] => {
    const v = overrides[key];
    if (v === undefined || v === null) return UAE_ARM[key];
    if (typeof v === "string") return (v.trim() ? v : UAE_ARM[key]) as Arm[K];
    if (Array.isArray(v)) return (v.length ? v : UAE_ARM[key]) as Arm[K];
    return v as Arm[K];
  };

  return {
    id: UAE_ARM.id,
    country: UAE_ARM.country,
    legalName: pick("legalName"),
    legalNameAr: pick("legalNameAr"),
    legalForm: pick("legalForm"),
    /* NOT overridable from Settings, and so not run through pick(). The
       artwork is a file in the repository, not a field somebody types,
       and the one way this could go wrong — a UAE document reverting to
       the Indian mark — is the fault being fixed. If the F.Z.E logo
       changes, the file changes. */
    logo: UAE_ARM.logo,
    logoPath: UAE_ARM.logoPath,
    addressLines: pick("addressLines"),
    phone: pick("phone"),
    email: pick("email"),
    website: pick("website"),
    registration: pick("registration"),
    currency: pick("currency"),
    tax: pick("tax"),
  };
}

export interface ArmProblem {
  /** What is wrong, in a sentence somebody can act on. */
  message: string;
  /** Whether the document should be stopped rather than only flagged. */
  blocking: boolean;
}

/**
 * What is wrong with an arm before its document goes to a customer.
 *
 * SILENCE WAS THE ORIGINAL FAULT. The Elmar quotation went out looking
 * entirely finished, with the wrong company on it, and nothing anywhere
 * said so — it took a customer-facing email and somebody reading it to
 * notice. Anything this cannot do correctly, it now says out loud
 * BEFORE the send rather than after.
 */
export function armProblems(arm: Arm | null, docType: string): ArmProblem[] {
  if (!arm) return [];
  const out: ArmProblem[] = [];

  if (!arm.legalName.trim()) {
    out.push({
      message: `No legal name is set for the ${arm.country} company, so the document would carry no company name at all.`,
      blocking: true,
    });
  }

  /* A TAX INVOICE IS THE ONE THAT MATTERS. A quotation with no tax on
     it is a commercial document and nobody's compliance problem; an
     invoice that charges a tax, or fails to, is. */
  const isInvoice = docType === "invoice";

  if (isInvoice && arm.tax.kind === "none") {
    out.push({
      message:
        `${arm.legalName} is not set up to charge tax, so this invoice will show no VAT. `
        + "That is correct only if the company is not VAT registered — "
        + "a Corporate Tax registration is not a VAT registration. "
        + "Confirm with the accountant before sending.",
      blocking: false,
    });
  }

  /* Charging a tax while printing no number to charge it under is the
     combination that cannot be defended to anybody. */
  const hasTaxNumber = arm.registration.some((r) => /TRN|VAT/i.test(r));
  if (arm.tax.kind === "vat" && !hasTaxNumber) {
    out.push({
      message:
        `${arm.legalName} is set to charge ${arm.tax.label} but has no TRN on its letterhead. `
        + "A tax invoice must show the number the tax is charged under.",
      blocking: true,
    });
  }

  return out;
}
