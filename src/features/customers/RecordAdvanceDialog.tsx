import { useEffect, useMemo, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import {
  blankVoucher, nextSerial, placeOfSupplyLabel, serialProblem, seriesPrefix,
  voucherProblem, voucherTax, type ReceiptVoucher, type SupplyKind,
} from "../../domain/receipts/voucher";
import { voucherModel } from "../../domain/receipts/voucherModel";
import { renderReceiptVoucherPdf, voucherFilename } from "../../documents/pdf/receiptVoucher";
import { saveVoucher, spentSerials } from "../../data/receiptVouchers";
import { sendInvoiceToCustomer } from "../../data/invoiceSend";
import { standingCc } from "../../domain/customers/invoiceDelivery";
import { fmtCurrencyPdf, moneyList } from "../../domain/currency/format";
import { STATE_NAMES } from "../../domain/geo/states";
import { senderNumber } from "../../domain/outreach/profileMail";
import {
  buildEmailHtml, buildEmailText, type EmailCompany, type EmailSender,
} from "../../domain/integrations/emailTemplate";
import { emailCompanyFrom } from "../../domain/integrations/emailIdentity";
import type { Customer } from "../../domain/customers/customer";
import type { IntegrationsApi } from "../../integrations/api";

/**
 * Money that arrived before anything was billed, and the voucher for it.
 *
 * REPORTED: "What if advance payment is received? Payment receipt option
 * must be there."
 *
 * A registered person who receives an advance has to issue a receipt
 * voucher — a document with prescribed particulars, not a thank-you
 * note. The CRM's payment acknowledgement says of itself that it is "not
 * a tax invoice or a receipt voucher under GST", correctly; this is the
 * thing it is not.
 *
 * ── WHAT IS ASKED AND WHY ────────────────────────────────────────────
 *
 * GOODS OR SERVICES is asked, never inferred from the description,
 * because it changes what the customer owes: an advance against services
 * attracts tax when it is received, one against goods does not. Getting
 * that from a keyword in a sentence somebody typed is not a tax position.
 *
 * INCLUSIVE OR EXCLUSIVE is asked for the same reason and a sharper one:
 * the rules fix no convention, so the document states the one used.
 *
 * NOTHING IS GUESSED. A rate nobody knows is "not determinable", which is
 * a real answer with a rule behind it, and the voucher says so on its
 * face rather than this screen inventing eighteen per cent quietly.
 */

const METHODS = ["NEFT / RTGS", "UPI", "Cheque", "Cash", "Credit card", "Demand draft", "Other"];

/* The ordinary slabs, plus the two answers that are not a number. */
const RATES: { label: string; value: string }[] = [
  { label: "18%", value: "18" },
  { label: "12%", value: "12" },
  { label: "28%", value: "28" },
  { label: "5%", value: "5" },
  { label: "Nil", value: "0" },
  { label: "Not determinable yet", value: "" },
];

interface Props {
  open: boolean;
  customer: Customer;
  currentUser: { id: string; name: string; email?: string; phone?: string };
  settings: Record<string, unknown>;
  companyId: string | null;
  api?: IntegrationsApi;
  onClose: () => void;
  /** A voucher was issued, so the account can reload its statement. */
  onIssued?: () => void;
}

export function RecordAdvanceDialog({
  open, customer, currentUser, settings, companyId, api, onClose, onIssued,
}: Props) {
  const toast = useToast();
  const company = (settings["company"] ?? {}) as Record<string, string>;
  const sellerState = String(company.state ?? "");

  const [v, setV] = useState<ReceiptVoucher>(() => ({
    ...blankVoucher(currentUser.id, companyId),
    customerId: customer.id,
    customerName: String(customer.company ?? customer.contact ?? ""),
    currency: String(customer.currency ?? "INR"),
    placeOfSupply: String(customer.state ?? ""),
    sellerState,
  }));
  const set = <K extends keyof ReceiptVoucher>(k: K, value: ReceiptVoucher[K]) =>
    setV((cur) => ({ ...cur, [k]: value }));

  const [busy, setBusy] = useState(false);
  const [serialTaken, setSerialTaken] = useState("");

  /* The next number in the series, suggested once. Suggested only: the
     database's unique index is what actually decides, and a number this
     screen reserved and then did not use would leave a gap. */
  useEffect(() => {
    if (!open) return;
    let live = true;
    const prefix = seriesPrefix(String(settings["receiptVoucherPrefix"] ?? "RV"), v.receivedOn);
    void spentSerials(companyId, prefix)
      .then((spent) => { if (live && !v.number) set("number", nextSerial(prefix, spent)); })
      .catch(() => { /* A suggestion that cannot be made is typed instead. */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, v.receivedOn]);

  const tax = useMemo(() => voucherTax(v), [v]);
  const problem = voucherProblem(v);

  const model = useMemo(() => voucherModel({
    voucher: v,
    company,
    customer: {
      address: customer.address, city: customer.city, state: customer.state,
      pincode: customer.pincode, country: customer.country, gstin: customer.gstin,
    },
    signatory: { name: String(settings["signatoryName"] ?? "") },
    money: (n) => fmtCurrencyPdf(n, v.currency),
  }), [v, company, customer, settings]);

  const issue = async (andSend: boolean) => {
    if (problem) { toast(problem, "bad"); return; }
    setBusy(true);
    try {
      const saved = await saveVoucher(v);
      onIssued?.();

      if (!andSend) {
        toast(`Receipt voucher ${saved.number} issued.`, "good");
        onClose();
        return;
      }
      if (!api) {
        toast(`Receipt voucher ${saved.number} issued. Sending needs a deployed site.`, "warn");
        onClose();
        return;
      }

      /* The PDF is built in this browser, from the voucher just saved —
         the server cannot draw it. */
      const pdf = renderReceiptVoucherPdf(model);
      const uri = pdf.output("datauristring");
      const base64 = uri.slice(uri.indexOf(",") + 1);
      const filename = voucherFilename(model);

      const emailCompany: EmailCompany = emailCompanyFrom(settings);
      const sender: EmailSender = {
        name: currentUser.name,
        email: currentUser.email ?? "",
        phone: senderNumber(currentUser.phone, settings["phone"]).number,
      };
      const body = [
        `Dear ${String(customer.contact ?? "").split(/\s+/)[0] || "Sir or Madam"},`,
        "",
        `Thank you — we have received ${moneyList(v.amount, v.currency)} from you on ${v.receivedOn}`
        + `${v.reference ? ` (reference ${v.reference})` : ""}.`,
        "",
        `Receipt voucher ${v.number} is attached. It is issued under section 31(3)(d) of the CGST Act, 2017`
        + " and carries the particulars your accounts team will need.",
        "",
        "The tax invoice will follow when the supply is made, and this advance will be set against it.",
        "",
        "Thank you,",
        emailCompany.name ?? "",
      ].filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n");

      const content = { body, sender, company: emailCompany, quotation: null, attachmentName: filename };
      const to = String(customer.email ?? "").trim();
      const result = await sendInvoiceToCustomer(api, {
        to,
        cc: standingCc({ customer: customer.ccEmails, to }),
        phone: String(customer.phone ?? ""),
        subject: `Receipt voucher ${v.number} from ${emailCompany.name ?? "us"}`,
        body: buildEmailText(content),
        html: buildEmailHtml(content),
        attachment: { base64, filename },
        companyId,
        facts: {
          invoiceNo: v.number,
          amount: moneyList(v.amount, v.currency),
          date: v.receivedOn,
          dueDate: "",
          us: emailCompany.name ?? "",
          contact: String(customer.contact ?? ""),
        },
        wantEmail: true,
        wantWhatsApp: true,
      });

      toast(
        `Receipt voucher ${saved.number} issued. ${result.message}`,
        result.ok ? "good" : result.emailed || result.whatsapped ? "warn" : "bad",
      );
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      /* The serial is the one error worth keeping the dialog open for:
         everything else typed is still right. */
      if (/already exists/i.test(message)) setSerialTaken(message);
      toast(message, "bad");
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <Modal
      open
      wide
      title="Record an advance"
      description={`${customer.company || customer.contact || "This customer"} — and issue the receipt voucher`}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button tone="quiet" onClick={() => void issue(false)} disabled={busy || !!problem}>
            Issue without sending
          </Button>
          <Button tone="primary" loading={busy} onClick={() => void issue(true)} disabled={!!problem}>
            Issue and send
          </Button>
        </>
      }
    >
      <div className="account-grid">
        <div className="account-main stack-wide">
          <div className="grid grid-2">
            <Field
              label="Voucher number"
              hint="At most 16 characters: letters, numerals, hyphen and slash."
              error={serialTaken || serialProblem(v.number) || undefined}
            >
              <Input
                className="mono"
                value={v.number}
                onChange={(e) => { setSerialTaken(""); set("number", e.target.value.toUpperCase()); }}
              />
            </Field>
            <Field label="Received on">
              <Input type="date" value={v.receivedOn} onChange={(e) => set("receivedOn", e.target.value)} />
            </Field>
            <Field label="Amount received">
              <Input
                type="number"
                value={v.amount || ""}
                onChange={(e) => set("amount", Number(e.target.value) || 0)}
              />
            </Field>
            <Field label="How it came">
              <Select value={v.method} onChange={(e) => set("method", e.target.value)}>
                <option value="">Select…</option>
                {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </Select>
            </Field>
            <Field label="Reference" hint="The UTR or cheque number they will quote back. Optional.">
              <Input value={v.reference} onChange={(e) => set("reference", e.target.value)} />
            </Field>
            <Field label="Place of supply" hint={placeOfSupplyLabel(v.placeOfSupply) || "Their state."}>
              <Select value={v.placeOfSupply} onChange={(e) => set("placeOfSupply", e.target.value)}>
                <option value="">Not determinable</option>
                {STATE_NAMES.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            </Field>
          </div>

          <Field
            label="What the advance is against"
            hint="A receipt voucher has to describe the supply."
          >
            <Textarea
              rows={2}
              value={v.description}
              onChange={(e) => set("description", e.target.value)}
              placeholder="Advance against supply of Microsoft 365 E3 (250 seats)"
            />
          </Field>

          <div className="grid grid-2">
            <Field
              label="Against goods or services?"
              hint="It decides whether tax is payable now. Asked, never guessed."
            >
              <Select value={v.supply} onChange={(e) => set("supply", e.target.value as SupplyKind)}>
                <option value="unknown">Not decided yet</option>
                <option value="services">Services</option>
                <option value="goods">Goods</option>
              </Select>
            </Field>
            <Field label="Rate of tax">
              <Select
                value={v.taxRate === null ? "" : String(v.taxRate)}
                onChange={(e) => set("taxRate", e.target.value === "" ? null : Number(e.target.value))}
                disabled={v.supply === "goods"}
              >
                {RATES.map((r) => <option key={r.label} value={r.value}>{r.label}</option>)}
              </Select>
            </Field>
          </div>

          <div className="stack">
            <label className="check">
              <input
                type="checkbox"
                checked={v.amountIsInclusive}
                onChange={(e) => set("amountIsInclusive", e.target.checked)}
              />
              <span>The amount received includes the tax</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={v.reverseCharge}
                onChange={(e) => set("reverseCharge", e.target.checked)}
              />
              <span>Tax is payable on reverse charge</span>
            </label>
          </div>
        </div>

        {/* What the customer will read, from the same model the PDF uses. */}
        <div className="account-form stack">
          <div className="pt-section-title">The voucher</div>
          <div className="acct-tile">
            <div className="acct-tile-label">{model.title}</div>
            <div className="acct-tile-figure">{model.number || "—"}</div>
            <div className="acct-tile-under">{model.date}</div>
          </div>
          <ul className="plain-list">
            {model.money.map(([label, value]) => (
              <li key={label}>
                <span className="muted">{label}</span>
                <div><strong>{value}</strong></div>
              </li>
            ))}
          </ul>
          <p className="muted" style={{ margin: 0 }}>{model.inWords}</p>
          {model.legends.map((l) => <p key={l} className="field-hint" style={{ margin: 0 }}>{l}</p>)}
          {tax.rate !== null && !model.recipient.gstin ? (
            <p className="field-msg">
              This customer has no GSTIN on their record, so the voucher will not carry one.
            </p>
          ) : null}
          {problem ? <p className="field-msg">{problem}</p> : null}
        </div>
      </div>
    </Modal>
  );
}
