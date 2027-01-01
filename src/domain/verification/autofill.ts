import { validateGSTIN } from "../gstin/validate";
import { isActiveRegistration, type GstinVerification } from "./gstin";

/**
 * What a GSTIN lookup should type into a form.
 *
 * THE RULE, AND IT IS THE WHOLE POINT: fill what is EMPTY, never replace
 * what a person typed. Somebody who has entered an address has a reason,
 * possibly that the one on the registration is years out of date — plenty
 * of businesses operate from somewhere other than their registered office,
 * and silently overwriting it with the register's version sends the goods
 * to the wrong place.
 *
 * This mirrors applyGstinVerification(), which does the same job for a
 * saved customer record. Two functions because the shapes differ — a
 * Customer is not a form — but the rule is deliberately identical, so the
 * registration link and the customer sheet cannot disagree about what a
 * lookup does.
 *
 * WHAT IS RETURNED AND WHY IT IS NOT JUST THE FIELDS. The caller needs to
 * tell the person what happened: which fields were filled, which were left
 * alone because they already held something, and — most importantly —
 * whether the registration is one they should be invoicing at all.
 */

export interface FillableFields {
  company: string;
  state: string;
  city: string;
  address: string;
  pincode: string;
  pan: string;
}

export interface FillResult {
  /** Only the fields that should change. Never a key whose value would be
   *  the same, so a caller can spread this and re-render nothing. */
  fills: Partial<FillableFields>;
  /** Fields the register could have filled but which already held
   *  something. Named so the screen can offer them rather than impose. */
  kept: Array<{ field: keyof FillableFields; typed: string; register: string }>;
  /** How the registration should be described. `tone` drives the colour;
   *  `blocking` means do not invoice this number. */
  status: { tone: "good" | "warn" | "bad"; text: string; blocking: boolean };
}

const clean = (v: string | null | undefined): string => String(v ?? "").trim();

/**
 * @param registration what the register said
 * @param current      what is in the form right now
 */
export function fieldsFromGstin(
  registration: GstinVerification,
  current: Partial<FillableFields>,
): FillResult {
  const fills: Partial<FillableFields> = {};
  const kept: FillResult["kept"] = [];

  const offer = (field: keyof FillableFields, value: string) => {
    const proposed = clean(value);
    if (!proposed) return;
    const typed = clean(current[field]);
    if (!typed) {
      fills[field] = proposed;
      return;
    }
    /* Already the same, give or take case and spacing — not a conflict,
       and listing it as one would cry wolf on every second lookup. */
    if (typed.toLowerCase().replace(/\s+/g, " ") === proposed.toLowerCase().replace(/\s+/g, " ")) return;
    kept.push({ field, typed, register: proposed });
  };

  /* The trade name is what people call the business and what they expect
     to see on a quotation; the legal name is what belongs on a tax
     invoice. Offer the trade name for the company field where there is
     one, and fall back to the legal name where there is not. The legal
     name is kept separately on the customer record by applyGstin. */
  offer("company", registration.tradeName || registration.legalName);
  offer("address", registration.address.line);
  offer("city", registration.address.city);
  offer("pincode", registration.address.pincode);

  /* The state comes off the GSTIN itself where the register did not say —
     the first two characters are the state code, and nothing can disagree
     with them. */
  const fromNumber = validateGSTIN(registration.gstin);
  offer("state", registration.address.state || (fromNumber.valid ? fromNumber.stateName ?? "" : ""));

  /* Characters 3–12 of any valid GSTIN are the holder's PAN. No provider,
     no call, no possibility of it being wrong if the GSTIN is right. */
  if (fromNumber.valid) offer("pan", fromNumber.pan);

  return { fills, kept, status: describe(registration) };
}

/**
 * How the registration should read to whoever is looking at it.
 *
 * A BLANK STATUS IS NOT TREATED AS ACTIVE. The register answered without
 * saying, and guessing in the reassuring direction is exactly how a
 * cancelled registration gets invoiced.
 */
export function describe(registration: GstinVerification): FillResult["status"] {
  const status = clean(registration.status);

  if (!status) {
    return { tone: "warn", blocking: false, text: "The register did not say whether this registration is active." };
  }
  if (isActiveRegistration(registration)) {
    return {
      tone: "good",
      blocking: false,
      text: `Active${registration.taxpayerType ? " · " + registration.taxpayerType : ""}`,
    };
  }
  if (/cancel/i.test(status)) {
    return {
      tone: "bad",
      blocking: true,
      text: `This GSTIN is cancelled${registration.cancelledOn ? " (from " + registration.cancelledOn + ")" : ""}. An invoice raised against it will be rejected.`,
    };
  }
  if (/susp/i.test(status)) {
    return {
      tone: "bad",
      blocking: true,
      text: `This GSTIN is suspended. Check with the customer before invoicing it.`,
    };
  }
  /* Something the register says that this CRM has no opinion about.
     Passed through rather than flattened into "unknown", because the
     register's own word is more use than ours. */
  return { tone: "warn", blocking: false, text: status };
}
