import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";

import { Modal } from "../../components/Modal";
import { Button } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import {
  previewTaxInvoiceWhatsApp, sendTaxInvoiceWhatsApp, whatsAppSendMessage,
  type TaxInvoiceWhatsAppAnswer,
} from "../../data/whatsappTaxInvoice";

/**
 * "Send the tax invoice on WhatsApp", with the message shown first.
 *
 * ── WHY THE PREVIEW IS FETCHED RATHER THAN BUILT HERE ────────────────
 *
 * The five values are read out of the bill on the server, by the same
 * code that sends them. Building a preview in the browser would be a
 * second implementation, and the one that disagrees would be the one a
 * person read before pressing Send.
 *
 * ── AND IT IS ALWAYS A PERSON PRESSING SEND ──────────────────────────
 *
 * Nothing sends this automatically. A tax invoice on somebody's phone is
 * a document, and the number it goes to is a decision.
 */

/** The template's own wording, with the values in place — what will be read. */
function bodyWith(v: string[]): string {
  return `Hello ${v[0]}, your tax invoice ${v[1]} dated ${v[2]} for INR ${v[3]} is attached `
    + `above as a PDF. Payment is due by ${v[4]}. For any clarification on this invoice, `
    + "please use the buttons below.";
}

const LABELS = ["Customer", "Invoice", "Dated", "Amount (INR)", "Due by"];

export function SendInvoiceWhatsAppDialog({ open, billId, invoiceNo, onClose, onSent }: {
  open: boolean;
  billId: string;
  /** For the heading, so the dialog names the invoice before it loads. */
  invoiceNo?: string;
  onClose: () => void;
  onSent?: () => void;
}) {
  const toast = useToast();
  const [answer, setAnswer] = useState<TaxInvoiceWhatsAppAnswer | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !billId) return;
    let live = true;
    setAnswer(null);
    setProblem("");
    void previewTaxInvoiceWhatsApp(billId)
      .then((a) => { if (live) setAnswer(a); })
      .catch((err) => { if (live) setProblem(err instanceof Error ? err.message : String(err)); });
    return () => { live = false; };
  }, [open, billId]);

  const send = async () => {
    setBusy(true);
    try {
      const result = await sendTaxInvoiceWhatsApp(billId);
      const sent = result.ok && result.sent;
      toast(whatsAppSendMessage(result), sent ? "good" : "bad");
      if (sent) { onSent?.(); onClose(); }
      else setAnswer(result);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const ready = answer?.ok === true;

  return (
    <Modal
      open
      title="Send this invoice on WhatsApp"
      description={invoiceNo || undefined}
      onClose={onClose}
      footer={
        <>
          <Button tone="quiet" onClick={onClose} disabled={busy}>Not now</Button>
          <Button tone="primary" loading={busy} disabled={!ready} onClick={() => void send()}>
            {ready ? "Send it" : "Cannot send yet"}
          </Button>
        </>
      }
    >
      <div className="stack-wide">
        {problem ? <div className="notice notice-bad"><span>{problem}</span></div> : null}

        {!answer && !problem ? <p className="muted">Checking what will be sent…</p> : null}

        {answer && !answer.ok ? (
          <div className="notice notice-bad">
            <div className="stack" style={{ gap: 6, width: "100%" }}>
              <strong>This cannot be sent yet.</strong>
              <ul className="plain-list">
                {answer.missing.map((m) => <li key={m}>{m}</li>)}
              </ul>
            </div>
          </div>
        ) : null}

        {ready && answer.ok ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              <MessageCircle size={14} /> To <strong>{answer.to}</strong>, with{" "}
              <strong>{answer.filename}</strong> attached.
            </p>

            {/* THE VALUES, NAMED. The template's wording is Meta's and
                cannot change; these five are the only part that is ours,
                so they are the part worth checking. */}
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {answer.variables.map((v, i) => (
                    <tr key={LABELS[i]}>
                      <td data-label="Field"><span className="muted">{LABELS[i]}</span></td>
                      <td data-label="Value"><strong>{v}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="notice">
              <span>{bodyWith(answer.variables)}</span>
            </div>

            {/* META'S OWN CODE, SHOWN. "Could not send" tells nobody
                whether to retry, fix the number or call Meta; 131026
                against a number says the number is not on WhatsApp. */}
            {answer.error ? (
              <div className="notice notice-bad">
                <span>
                  {answer.error}
                  {answer.code ? <span className="muted"> (Meta error {answer.code})</span> : null}
                </span>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
