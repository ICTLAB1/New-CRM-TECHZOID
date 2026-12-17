/**
 * A receipt voucher, rendered by the code that issues it.
 *
 *   npx vite-node scripts/preview-voucher.ts
 */
import { writeFileSync } from "node:fs";
import { SETTINGS } from "../src/app/demoData";
import { blankVoucher, type ReceiptVoucher } from "../src/domain/receipts/voucher";
import { voucherModel } from "../src/domain/receipts/voucherModel";
import { renderReceiptVoucherPdf, voucherFilename } from "../src/documents/pdf/receiptVoucher";
import { fmtCurrencyPdf } from "../src/domain/currency/format";

const company = SETTINGS["company"] as Record<string, string>;

const make = (over: Partial<ReceiptVoucher>, name: string) => {
  const v: ReceiptVoucher = {
    ...blankVoucher("u1", "co1"),
    customerName: "Acme Manufacturing India Pvt Ltd",
    number: "RV/26-27/0007",
    receivedOn: "2026-12-17",
    amount: 1180000,
    description: "Advance against supply and deployment of Microsoft 365 E3 (250 seats)",
    method: "NEFT",
    reference: "HDFCN52026121700918",
    supply: "services",
    taxRate: 18,
    placeOfSupply: "Delhi",
    sellerState: String(company.state ?? "Delhi"),
    ...over,
  };
  const m = voucherModel({
    voucher: v,
    company,
    customer: {
      address: "Plot 88, Sector 63, Industrial Area Phase III",
      city: "New Delhi", state: "Delhi", pincode: "110034", country: "India",
      gstin: "07AAPFU0939F1ZX",
    },
    signatory: { name: String(SETTINGS["signatoryName"] ?? ""), designation: "" },
    money: (n) => fmtCurrencyPdf(n, v.currency),
  });
  writeFileSync(`tmp/${name}`, Buffer.from(renderReceiptVoucherPdf(m).output("arraybuffer")));
  console.log(`${name}  ${voucherFilename(m)}`);
};

make({}, "voucher-services.pdf");
make({ supply: "goods", number: "RV/26-27/0008" }, "voucher-goods.pdf");
make({ placeOfSupply: "Maharashtra", taxRate: null, number: "RV/26-27/0009" }, "voucher-unknown.pdf");
