import { IS_SAAS, neutralTerms } from "../edition";
import { GENERIC_QUOTATION_TERMS } from "./genericTerms";
/* eslint-disable max-len */
/**
 * TERMS & CONDITIONS - QUOTATION, as supplied by the company.
 *
 * Sixteen sections, one entry each, the sub-clauses of a section separated
 * by newlines so that the renderer sets the heading once and the numbered
 * sub-clauses under it. The wording is the company's own and is reproduced
 * exactly, with four deliberate departures:
 *
 *  - The full legal name in clause 1.3 is {{company}}, substituted at the
 *    moment a document is raised, so the schedule does not go stale if the
 *    company is renamed. The short form "TechZoid", which the schedule
 *    uses throughout after defining it there, is left as written.
 *
 *  - Bullets under 4.2 are written "- ", not with a bullet character.
 *    jsPDF cannot encode U+2022 and silently substitutes a hyphen, so
 *    writing the hyphen is what you actually get either way.
 *
 *  - The en dash in "SCOPE OF SUPPLY - SOFTWARE LICENSING" is a hyphen,
 *    for the same encoding reason.
 *
 *  - CLAUSE 3.5 AND THE GeM NOTE ARE CARRIED OVER from the terms this
 *    schedule replaces, and were not in the supplied document. Both are
 *    things the company would lose on every quotation if the replacement
 *    were literal:
 *
 *      3.5 is the TDS exemption, with its CBDT notification citation. It
 *      is what stops a customer withholding tax on a software licence
 *      sale, and it sits in TAXES AND GST because that is the section it
 *      belongs to, keeping the supplied numbering of the sixteen sections
 *      intact.
 *
 *      The GeM note says the GeM bid conditions prevail over these terms
 *      where they conflict. It is a note, not a term - numbering it would
 *      make it one of the things it overrides - so it prints after the
 *      numbered clauses and renumbers nothing.
 *
 *    Strike either one and the schedule is exactly as supplied.
 *
 * Standing caveat: these are commercial terms supplied by the company, not
 * legal advice from this CRM. Sections 2, 5, 8, 12 and 15 are the ones
 * tested when something goes wrong.
 */
const QUOTATION_TERMS_TECHZOID: readonly string[] = [
  "QUOTATION VALIDITY: 1.1 This quotation shall remain valid for the period specifically mentioned in the quotation.\n1.2 Prices, product availability, licensing terms and commercial conditions are subject to change after the validity period.\n1.3 Any extension of quotation validity shall require written confirmation from {{company}} (\"TechZoid\" or \"Company\").",
  "PRICE AND FOREIGN EXCHANGE VARIATION: 2.1 All quoted prices are indicative and subject to revision due to fluctuations in the USD/INR exchange rate and other applicable foreign currency movements at the time of actual order loading or procurement.\n2.2 In the event of any exchange rate fluctuation, OEM price revision, distributor price change or other applicable commercial revision between quotation issuance and order processing, TechZoid reserves the right to revise the quoted price accordingly.\n2.3 The final applicable price shall be confirmed at the time of order loading, procurement or invoicing, as applicable.\n2.4 Any increase or decrease in the underlying OEM or distributor pricing may be reflected in the final billing amount.",
  "TAXES AND GST: 3.1 All quoted prices are exclusive of applicable taxes unless expressly stated otherwise.\n3.2 GST at the prevailing applicable rate, currently 18% where applicable, shall be charged additionally at the time of invoicing.\n3.3 Any change in applicable GST rates, statutory levies or government taxes shall be reflected in the final invoice in accordance with applicable law.\n3.4 The Customer shall provide valid GSTIN and billing details before invoice generation.\n3.5 No TDS shall be deducted on the purchase of software licenses wherever the transaction qualifies for exemption under applicable provisions of the Income-tax Act, 1961, read with CBDT Notification No. 21/2012 [F. No. 142/10/2012-SO (TPL)], S.O. 1323(E), dated 13 June 2012, effective from 1 July 2012. The exemption shall be subject to fulfilment of the prescribed conditions under the applicable law.",
  "SCOPE OF SUPPLY - SOFTWARE LICENSING: 4.1 TechZoid's scope of supply under this quotation is strictly limited to the supply and provisioning of the specified software licenses or subscriptions.\n4.2 The scope expressly excludes:\n- Software implementation and deployment.\n- Installation and configuration.\n- Data migration and integration.\n- End-user training and knowledge transfer.\n- Technical support and troubleshooting.\n- Ongoing administration and management.\n- Any other professional or consulting services.\n4.3 Any additional services required by the Customer shall be quoted separately and shall be subject to a mutually agreed scope of work and commercial terms.\n4.4 TechZoid shall not be responsible for implementation, operational or service-related activities unless expressly agreed in writing under a separate engagement.",
  "PAYMENT TERMS: 5.1 Payment shall be made strictly in accordance with the payment terms specified in the quotation or Proforma Invoice.\n5.2 Payment obligations shall remain independent of implementation, deployment, training, technical support, internal approvals or other service-related dependencies that are outside the agreed scope of supply.\n5.3 The Customer shall not withhold, delay, defer or condition payment against the supplied licenses on the basis of implementation, training, technical support or other services that are not included in the quotation.\n5.4 For advance-payment orders, license provisioning shall commence only after realization of the required payment.\n5.5 Any approved credit arrangement shall be governed by the specific credit terms agreed in writing.",
  "SUBSCRIPTION AND LICENSE ACTIVATION: 6.1 All licenses and subscriptions supplied under this quotation shall be subscription-based unless expressly specified otherwise.\n6.2 License activation and provisioning shall commence upon successful order processing and completion of the applicable OEM or distributor procedures.\n6.3 Subscription validity shall be governed by the activation date, subscription term and applicable OEM licensing policies.\n6.4 The Customer shall provide accurate tenant details, domain information, user details and other necessary information required for license provisioning.\n6.5 Any delay caused by incorrect information, incomplete documentation, Customer-side approvals or OEM processing shall not be attributable to TechZoid.\n6.6 Once licenses have been provisioned, activated or assigned, they shall generally be non-cancellable and non-refundable, subject to OEM policies and applicable law.",
  "DISCOUNTS AND PROMOTIONAL PRICING: 7.1 Any applicable OEM discounts, promotional offers, rebates, incentives or special pricing shall be considered at the time of actual order loading or invoicing, subject to eligibility and availability.\n7.2 Promotional pricing is subject to the applicable OEM or distributor's terms, conditions, approval and validity period.\n7.3 TechZoid does not guarantee the continuation of any promotional offer, special discount or incentive beyond its applicable validity period.\n7.4 If an OEM or distributor withdraws, revises or discontinues an offer before order loading, TechZoid reserves the right to revise the commercial terms accordingly.\n7.5 No retrospective discount or promotional adjustment shall be applicable unless expressly approved in writing by TechZoid.",
  "ORDER CONFIRMATION AND CANCELLATION: 8.1 Orders shall be considered confirmed upon receipt of an authorized purchase order, written confirmation or agreed advance payment, as applicable.\n8.2 Once an order has been loaded with the OEM or distributor, initiated for procurement or processed for provisioning, cancellation shall not be permitted without TechZoid's written approval.\n8.3 Any cancellation approved by TechZoid shall be subject to applicable OEM cancellation charges, distributor charges and reasonable costs and losses incurred by the Company.\n8.4 No refund shall be applicable for activated, provisioned, customized or otherwise non-returnable licenses, except where required by applicable law or expressly approved by the relevant OEM and TechZoid.",
  "DELIVERY AND PROVISIONING: 9.1 Delivery and activation timelines are indicative unless specifically committed in writing.\n9.2 Delivery timelines shall depend on OEM, distributor, procurement and provisioning procedures.\n9.3 TechZoid shall not be liable for delays arising from OEM systems, distributor processing, third-party platforms or circumstances beyond its reasonable control, subject to applicable law.\n9.4 Electronic licenses and subscription details shall be delivered through the registered email address or applicable OEM portal.",
  "CUSTOMER RESPONSIBILITIES: 10.1 The Customer shall verify the product name, SKU, edition, subscription duration, number of users and specifications before confirming the order.\n10.2 The Customer shall ensure that the required licensing eligibility, tenant configuration and OEM prerequisites are fulfilled.\n10.3 Any incorrect information or delay in providing necessary details may affect order processing and activation timelines.\n10.4 The Customer shall remain responsible for compliance with the applicable OEM licensing terms and conditions.",
  "OEM AND THIRD-PARTY DEPENDENCIES: 11.1 All software products, licenses and subscriptions are subject to the respective OEM's terms, policies, eligibility requirements and licensing agreements.\n11.2 TechZoid shall act as the supplier and provisioning intermediary, as applicable, and shall not be responsible for independent decisions made by the OEM concerning product availability, licensing eligibility, feature changes, platform restrictions or discontinuation.\n11.3 Any OEM-related issue shall be handled in accordance with the applicable OEM procedures and the Company's agreed scope of responsibility.",
  "LIMITATION OF LIABILITY: 12.1 TechZoid shall not be liable for indirect, incidental, special or consequential damages, including loss of business, revenue, profits, anticipated savings or data, to the maximum extent permitted by applicable law.\n12.2 Subject to non-excludable statutory rights, the Company's aggregate liability arising from this quotation shall not exceed the amount actually received by TechZoid for the specific goods or services giving rise to the claim.\n12.3 Nothing in these terms shall exclude liability for fraud, fraudulent misrepresentation or any liability that cannot legally be excluded or limited.",
  "QUOTATION CONFIDENTIALITY: 13.1 All commercial pricing, quotations, proposals and related business information provided by TechZoid are intended solely for the designated Customer.\n13.2 The Customer shall not reproduce, circulate or disclose confidential commercial information to unauthorized third parties without prior written consent, except where disclosure is required by law or legitimate procurement requirements.",
  "DISPUTES AND COMMERCIAL INTERPRETATION: 14.1 Any disagreement concerning pricing, order processing, product specifications, scope of supply or commercial interpretation shall first be referred to TechZoid's authorized management for review.\n14.2 TechZoid's written commercial determination shall govern its internal order processing and commercial administration, subject to the mutually agreed contractual terms and applicable law.\n14.3 Neither party shall have unilateral authority to conclusively determine a legal dispute. Any unresolved dispute shall be dealt with through the dispute-resolution procedure agreed between the parties and applicable Indian law.",
  "GOVERNING LAW AND JURISDICTION: 15.1 This quotation and the resulting transaction shall be governed by the laws of India.\n15.2 Subject to applicable statutory provisions and any valid arbitration agreement, courts of competent jurisdiction at New Delhi shall have jurisdiction over disputes arising from this quotation.",
  "ACCEPTANCE: 16.1 Submission of a purchase order, written acceptance, confirmation to proceed or payment against this quotation shall constitute acceptance of the applicable commercial terms and conditions.\n16.2 Any deviation or additional condition proposed by the Customer shall be valid only upon written acceptance by an authorized representative of TechZoid.",
  "Important Note: For Government and GeM transactions, the applicable GeM bid conditions, contract terms, SLA and statutory requirements shall prevail over these standard quotation terms wherever there is any inconsistency.",
  "IMPORTANT COMMERCIAL NOTE: TechZoid's scope is strictly limited to license supply and provisioning. Implementation, deployment, training and technical support are excluded unless expressly agreed in writing. Payment obligations are independent of such excluded services. Prices are subject to USD/INR exchange-rate movements and OEM/distributor revisions at order loading. Applicable GST shall be charged additionally.",
];

/* The subscription edition: the same clauses with TechZoid's short name
   replaced by "the Company", so a customer's documents never name another
   business. Their admin edits the wording under Settings → Terms. */
export const QUOTATION_TERMS: readonly string[] = IS_SAAS ? GENERIC_QUOTATION_TERMS : QUOTATION_TERMS_TECHZOID;
/* neutralTerms stays imported for older callers. */
void neutralTerms;
