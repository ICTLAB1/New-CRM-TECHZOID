import { useEffect, useMemo, useState } from "react";
import { Modal } from "../../components/Modal";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import {
  blankRefund, refundable, refundProblem, type RefundVoucher,
} from "../../domain/receipts/refund";
import { nextSerial, serialProblem, seriesPrefix, type ReceiptVoucher } from "../../domain/receipts/voucher";
import { refundModel } from "../../domain/receipts/voucherModel";
import { renderReceiptVoucherPdf, voucherFilename } from "../../documents/pdf/receiptVoucher";
import { issueRefund, spentSerials } from "../../data/receiptVouchers";
import { sendInvoiceToCustomer } from "../../data/invoiceSend";
import { standingCc } from "../../domain/customers/invoiceDelivery";
import { fmtCurrencyPdf, moneyList } from "../../domain/currency/format";
import { senderNumber } from "../../domain/outreach/profileMail";
import {
  buildEmailHtml, buildEmailText, type EmailCompany, type EmailSender,
} from "../../domain/integrations/emailTemplate";
import { emailCompanyFrom } from "../../domain/integrations/emailIdentity";
import type { Customer } from "../../domain/customers/customer";
import type { IntegrationsApi } from "../../integrations/api";

const METHODS = ["NEFT / RTGS", "UPI", "Cheque", "Cash", "Credit card", "Demand draft", "Other"];

/**
 * Giving an advance back, with the voucher that records it.
 *
 * WHEN THIS IS THE RIGHT DOCUMENT. A receipt voucher was issued, and then
 * the supply does not happen. Section 31(3)(e) allows a refund voucher
 * where no supply was made AND no tax invoice was issued against the
 * advance. Once an invoice has gone out this is the wrong document, and
 * the form says so rather than letting somebody raise one anyway — see
 * `refundProblem`, which is checked before anything can be pressed.
 *
 * THE TAX IS NOT RECOMPUTED. It is the tax already paid on the advance,
 * in proportion to what is going back. Recomputing would quietly correct
 * the earlier voucher and leave two documents disagreeing about one sum.
 */

interface Props {
  open: boolean;
  against: ReceiptVoucher;
  customer: Customer;
  currentUser: { id: string; name: string; email?: string; phone?: string };
  settings: Record<string, unknown>;
  companyId: string | null;
  api?: IntegrationsApi;
  onClose: () => void;
  onIssued?: () => void;
}

export function RefundAdvanceDialog({
  open, against, customer, currentUser, settings, companyId, api, onClose, onIssued,
}: Props) {
  const toast = useToast();
  const company = (settings["company"] ?? {}) as Record<string, string>;

  const [r, setR] = useState<RefundVoucher>(() => blankRefund(currentUser.id, companyId, against));
  const set = <K extends keyof RefundVoucher>(k: K, value: RefundVoucher[K]) =>
    setR((cur) => ({ ...cur, [k]: value }));
  const [busy, setBusy] = useState(false);
  const [serialTaken, setSerialTaken] = useState("");

  /* Its own series, kept apart from the receipts: GSTR-1 wants the two
     ranges declared separately, and one string cannot be consecutive in
     both. */
  useEffect(() => {
    if (!open) return;
    let live = true;
    const prefix = seriesPrefix(String(settings["refundVoucherPrefix"] ?? "RF"), r.refundedOn);
    void spentSerials(companyId, prefix)
      .then((spent) => { if (live && !r.number) set("number", nextSerial(prefix, spent)); })
      .catch(() => { /* A suggestion that cannot be made is typed instead. */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, r.refundedOn]);

  const model = useMemo(() => refundModel({
    refund: r,
    against,
    company,
    customer: {
      address: customer.address, city: customer.city, state: customer.state,
      pincode: customer.pincode, country: customer.country, gstin: customer.gstin,
    },
    signatory: { name: String(settings["signatoryName"] ?? "") },
    money: (n) => fmtCurrencyPdf(n, r.currency),
  }), [r, against, company, customer, settings]);

  const problem = refundProblem(r, against);
  const left = refundable(against);

  const issue = async (andSend: boolean) => {
    if (problem) { toast(problem, "bad"); return; }
    setBusy(true);
    try {
      await issueRefund(r, against);
      onIssued?.();

      if (!andSend || !api) {
        toast(
          `Refund voucher ${r.number} issued.${andSend ? " Sending needs a deployed site." : ""}`,
          andSend && !api ? "warn" : "good",
        );
        onClose();
        return;
      }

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
        `We have refunded ${moneyList(r.amount, r.currency)} to you`
        + `${r.reference ? ` (reference ${r.reference})` : ""}.`,
        "",
        `Refund voucher ${r.number} is attached. It is issued under section 31(3)(e) of the CGST Act,`
        + ` 2017 against receipt voucher ${r.againstNumber} dated ${r.againstDate}.`,
        r.reason ? "" : "",
        r.reason,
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
        subject: `Refund voucher ${r.number} from ${emailCompany.name ?? "us"}`,
        body: buildEmailText(content),
        html: buildEmailHtml(content),
        attachment: { base64, filename },
        companyId,
        facts: {
          invoiceNo: r.number,
          amount: moneyList(r.amount, r.currency),
          date: r.refundedOn,
          dueDate: "",
          us: emailCompany.name ?? "",
          contact: String(customer.contact ?? ""),
        },
        wantEmail: true,
        wantWhatsApp: true,
      });

      toast(
        `Refund voucher ${r.number} issued. ${result.message}`,
        result.ok ? "good" : result.emailed || result.whatsapped ? "warn" : "bad",
      );
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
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
      title="Refund an advance"
      description={`Against receipt voucher ${against.number} · ${moneyList(left, against.currency)} left`}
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
              label="Refund voucher number"
              hint="Its own series, apart from the receipts."
              error={serialTaken || serialProblem(r.number) || undefined}
            >
              <Input
                className="mono"
                value={r.number}
                onChange={(e) => { setSerialTaken(""); set("number", e.target.value.toUpperCase()); }}
              />
            </Field>
            <Field label="Refunded on">
              <Input type="date" value={r.refundedOn} onChange={(e) => set("refundedOn", e.target.value)} />
            </Field>
            <Field label="Amount refunded" hint={`At most ${moneyList(left, r.currency)}.`}>
              <Input
                type="number"
                value={r.amount || ""}
                onChange={(e) => set("amount", Number(e.target.value) || 0)}
              />
            </Field>
            <Field label="How it went back">
              <Select value={r.method} onChange={(e) => set("method", e.target.value)}>
                <option value="">Select…</option>
                {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </Select>
            </Field>
            <Field label="Reference" hint="The UTR or cheque number. Optional.">
              <Input value={r.reference} onChange={(e) => set("reference", e.target.value)} />
            </Field>
            <Field label="In respect of">
              <Input value={r.description} onChange={(e) => set("description", e.target.value)} />
            </Field>
          </div>

          <Field
            label="Why it went back"
            hint="Not a prescribed particular — the question everybody asks of a refund six months later."
          >
            <Textarea
              rows={2}
              value={r.reason}
              onChange={(e) => set("reason", e.target.value)}
              placeholder="The customer withdrew the requirement before any supply was made."
            />
          </Field>
        </div>

        <div className="account-form stack">
          <div className="pt-section-title">The voucher</div>
          <div className="acct-tile">
            <div className="acct-tile-label">{model.title}</div>
            <div className="acct-tile-figure">{model.number || "—"}</div>
            <div className="acct-tile-under">{model.receipt[0]?.[1]}</div>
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
          {problem ? <p className="field-msg">{problem}</p> : null}
        </div>
      </div>
    </Modal>
  );
}
