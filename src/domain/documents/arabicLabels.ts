/**
 * The Arabic beside the English, on a document a UAE customer reads.
 *
 * WHAT IS AND IS NOT TRANSLATED. Only the FIXED furniture of a document —
 * its title, the column headings, the names of the totals, the headings
 * over the address boxes. The things people type are printed exactly as
 * they typed them: company names, addresses, item descriptions, terms,
 * notes. Machine-translating a product description onto a document that
 * commits the company to a price would be inventing words and attributing
 * them to TechZoid. If the UAE arm wants an item described in Arabic, they
 * type it in Arabic and it prints as typed.
 *
 * WHY KEYED BY THE ENGLISH. The model decides which labels a document
 * carries, and several of them are admin-editable in Settings. Keying the
 * Arabic by the English text means the model keeps deciding, this file
 * only answers "and how is that said in Arabic", and a label somebody has
 * renamed simply has no Arabic rather than printing the wrong one. An
 * unknown label returns "" and the document prints English alone — the
 * failure is a missing translation, never a wrong one.
 *
 * NOT CHECKED BY A NATIVE SPEAKER. These are the standard terms used on
 * UAE commercial documents, but nobody who reads Arabic has yet read them
 * in place. They should be looked over before the first document goes to a
 * customer. That is a real caveat and it belongs in the code, not only in
 * a message that scrolls away.
 */

const LABELS: Record<string, string> = {
  /* Document titles. "عرض سعر" is what a UAE company calls a quotation —
     literally "price offer" — and is more usual on a document than the
     more literal "اقتباس", which means a quotation in the sense of
     quoting somebody's words. */
  "Quotation": "عرض سعر",
  "Proforma Invoice": "فاتورة مبدئية",
  "Tax Invoice": "فاتورة ضريبية",
  "Invoice": "فاتورة",
  "Purchase Order": "أمر شراء",

  /* The address boxes. */
  "Quoted To": "عرض سعر إلى",
  "Bill To": "فاتورة إلى",
  "Billing Address": "عنوان الفوترة",
  "Shipping Address": "عنوان الشحن",
  "Ship To": "الشحن إلى",

  /* The metadata beside the title. */
  "Date": "التاريخ",
  "Valid Until": "صالح حتى",
  "Due Date": "تاريخ الاستحقاق",
  "Currency": "العملة",
  "Revision": "المراجعة",
  "Reference": "المرجع",
  "Customer Reference": "مرجع العميل",
  "Payment Terms": "شروط الدفع",
  "Delivery Terms": "شروط التسليم",

  /* The items table. */
  "S.No": "م",
  "Sr.": "م",
  "SR. NO.": "م",
  "Description": "الوصف",
  "PRODUCT / SERVICE DESCRIPTION": "وصف المنتج / الخدمة",
  "PART / SKU": "رقم الصنف",
  "HSN / SAC": "رمز التعريفة",
  "Taxable Value": "القيمة الخاضعة للضريبة",
  "Total Discount": "إجمالي الخصم",
  "Discount on Total": "خصم على الإجمالي",
  "Brand": "العلامة التجارية",
  "SKU": "رمز المنتج",
  "HSN": "رمز التعريفة",
  "Qty": "الكمية",
  "Unit": "الوحدة",
  "Rate": "السعر",
  "Unit Price": "سعر الوحدة",
  "Disc %": "الخصم %",
  "Discount": "الخصم",
  "Amount": "المبلغ",

  /* The totals. VAT is the UAE's tax; the Indian ones are left out of this
     list deliberately, because a document carrying CGST is an Indian
     document and is not printed in Arabic. */
  "Subtotal": "المجموع الفرعي",
  "VAT": "ضريبة القيمة المضافة",
    "Total": "الإجمالي",
  "Grand Total": "الإجمالي الكلي",
  "Round Off": "التقريب",
  "Amount in Words": "المبلغ كتابة",

  /* The blocks below. */
  "Terms & Conditions": "الشروط والأحكام",
  "Terms and Conditions": "الشروط والأحكام",
  "Bank Details": "تفاصيل البنك",
  "Notes": "ملاحظات",
  "Customer Acceptance": "موافقة العميل",
  "Authorised Signatory": "التوقيع المعتمد",
  "TRN": "الرقم الضريبي",
  "Item": "الصنف",
  "Summary": "ملخص",
  "No.": "رقم",
  "Date of Issue": "تاريخ الإصدار",

  /* ── THE ONE SENTENCE IN HERE, AND WHY IT EARNS ITS PLACE ──────────
  
     Everything above is a label. This is a sentence, which this file
     otherwise refuses on the grounds that machine-translating prose onto
     a document that commits the company to a price is inventing words
     and attributing them to TechZoid.
  
     It is here because it is the line that PROTECTS the company, and it
     protects nobody it cannot be read by. It stops a quotation being
     filed as an invoice, paid, or entered as tax payable — and a UAE
     finance clerk who reads Arabic and not English gets no warning at
     all from an English-only version of it. A label losing its Arabic
     costs a little clarity; this losing its Arabic costs the thing it
     was written for.
  
     It is still fixed furniture: the same words on every quotation,
     written once, never assembled from anything anybody typed. */
  "This is a quotation, not an invoice. No payment is due on it and no tax is payable until an invoice is raised.":
    "هذا عرض سعر وليس فاتورة. لا يستحق أي دفع بموجبه ولا تستحق أي ضريبة حتى تصدر فاتورة.",
};

/**
 * The Arabic for a label, or "" when there is none.
 *
 * Matching ignores case and surrounding space, and ignores a trailing
 * colon, because the same heading is written "Bill To" in one place and
 * "Bill To:" in another and they are plainly the same heading.
 */
export function arabicLabel(english: unknown): string {
  /* ONLY THE FIRST LINE, AND WITHOUT THE PARENTHESIS. A column heading is
     written "UNIT PRICE\n(AED)" and a tax row "VAT @ 5%": the currency and
     the rate belong to the figures, not to the name of the thing, and they
     are already printed. Normalising them away means one entry answers for
     every currency and every rate, instead of a table of near-duplicates
     that goes stale the day a rate changes. */
  const key = (String(english ?? "").split("\n")[0] ?? "")
    .trim()
    .replace(/[:：]\s*$/, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s*@\s*[\d.]+\s*%\s*$/, "")
    .trim();
  if (!key) return "";
  const exact = LABELS[key];
  if (exact) return exact;
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(LABELS)) {
    if (k.toLowerCase() === lower) return v;
  }
  return "";
}

/**
 * "Subtotal" and "VAT @ 5%" with the English beside it, ready to print.
 *
 * Returns the English alone when there is no Arabic for it, so a caller
 * never has to decide what to do about a gap.
 */
export function bilingual(english: unknown, on: boolean): string {
  const text = String(english ?? "");
  if (!on) return text;
  const ar = arabicLabel(text);
  return ar ? `${text}  ·  ${ar}` : text;
}
