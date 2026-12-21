/**
 * Terms for the subscription edition (ZoidFlow).
 *
 * TechZoid's schedules are written for software licensing — activation,
 * OEM terms, licence keys, courts at New Delhi. ZoidFlow is sold to every
 * kind of business, so its customers start from standard Indian B2B terms
 * that suit goods or services, and edit them under Settings → Terms.
 *
 * Commercial boilerplate, not legal advice: each customer should have their
 * own adviser review the liability, cancellation and jurisdiction clauses.
 */

const JURISDICTION = "the competent courts at the place of {{company}}'s registered office";

export const GENERIC_QUOTATION_TERMS: readonly string[] = [
  "QUOTATION VALIDITY: This quotation is valid for the period stated on it; where none is stated, for 15 days from the date of issue. Prices and availability may change thereafter.",
  "PRICES AND TAXES: Prices are exclusive of GST and other applicable taxes unless stated otherwise. GST will be charged at the rate prevailing on the date of invoice.",
  "PAYMENT TERMS: Payment shall be made as per the payment terms stated on this quotation. Unless otherwise agreed in writing, an advance is required to confirm the order.",
  "ORDER CONFIRMATION: An order is confirmed only on receipt of a purchase order, written acceptance or the agreed advance payment.",
  "DELIVERY: Delivery and completion dates are estimates and depend on availability, receipt of payment and of all information needed from the customer. We will tell you promptly of any expected delay.",
  "SCOPE: Only the items and services listed on this quotation are included. Anything not listed — such as installation, transport, insurance or training — is excluded unless stated.",
  "CUSTOMER RESPONSIBILITIES: The customer shall check the specifications, quantities, delivery address and billing details on this quotation before ordering. Changes after confirmation may affect price and delivery.",
  "WARRANTY: Products carry the manufacturer's or our standard warranty where applicable. Warranty does not cover misuse, accidental damage or normal wear and tear.",
  "CANCELLATION AND RETURNS: Once an order is confirmed and processing has begun, it may be cancelled or returned only by prior written agreement, and charges already incurred are payable.",
  "LIMITATION OF LIABILITY: To the extent permitted by law, our liability is limited to the value of the goods or services giving rise to the claim, and excludes indirect or consequential loss.",
  "FORCE MAJEURE: {{company}} shall not be liable for delay or failure caused by events beyond its reasonable control, including natural disasters, government action, strikes or transport disruption.",
  "CONFIDENTIALITY: The prices and terms in this quotation are confidential to the addressee and shall not be shared with third parties without our written consent.",
  `GOVERNING LAW AND JURISDICTION: This quotation is governed by the laws of India, and disputes are subject to ${JURISDICTION}.`,
  "ACCEPTANCE: A purchase order, written acceptance or payment against this quotation constitutes acceptance of these terms.",
];

export const GENERIC_SALE_TERMS: readonly string[] = [
  "VALIDITY: This proforma invoice is valid for the period stated on it; where none is stated, for 15 days from the date of issue.",
  "PRICES AND TAXES: Amounts are as stated, with GST charged at the prevailing rate. Any change in tax rates before invoicing will be applied.",
  "PAYMENT: Payment is due as per the terms stated on this proforma invoice. Processing begins on receipt of the agreed payment.",
  "BANK DETAILS: Pay only to the bank account printed on this document. {{company}} will never change its bank details by email; verify any such message by phone first.",
  "DELIVERY: Delivery dates are estimates and run from receipt of payment and of all required information.",
  "CANCELLATION: Once payment is received and the order is processed, cancellation is possible only by written agreement, and charges already incurred are payable.",
  "WARRANTY: Products carry the manufacturer's or our standard warranty where applicable.",
  "LIMITATION OF LIABILITY: Our liability is limited to the value of the goods or services concerned, and excludes indirect or consequential loss.",
  "FORCE MAJEURE: {{company}} shall not be liable for delay or failure caused by events beyond its reasonable control.",
  `GOVERNING LAW AND JURISDICTION: Governed by the laws of India; disputes are subject to ${JURISDICTION}.`,
  "ACCEPTANCE: Payment against this proforma invoice constitutes acceptance of these terms.",
];

/**
 * Any other TechZoid set, made fit for any business: clauses about
 * software licences, publishers, activation, OEMs or GeM are dropped, and
 * New Delhi is replaced by the customer's own place of business.
 */
export function anyBusiness(terms: readonly string[]): readonly string[] {
  return terms
    .filter((t) => !/software|licen[cs]|publisher|activation|tenant|\bOEM\b|\bGeM\b|entitlement/i.test(t))
    .map((t) => t
      .replace(/the exclusive jurisdiction of the courts at New Delhi, India/g, `the exclusive jurisdiction of ${JURISDICTION}`)
      .replace(/arbitration seated in New Delhi, India/g, "arbitration seated at the place of {{company}}'s registered office")
      .replace(/Ex Works \(EXW\) New Delhi, India/g, "Ex Works (EXW) at {{company}}'s premises")
      .replace(/Hardware products are subject to/g, "Products are subject to")
      .replace(/Hardware is covered by/g, "Products are covered by"));
}
