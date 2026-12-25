import { useEffect, useState } from "react";
import { Card, Chip, Field, Input } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { fnUrl } from "../../data/functions";
import {
  whatsappStatus, type WhatsAppStatus, type WhatsAppTemplateStatus,
} from "../../data/whatsappStatus";

/**
 * WhatsApp: what goes out by itself, and whether any of it can.
 *
 * EVERY SWITCH STARTS OFF, and that is the point of the screen. Eight
 * automatic messages were asked for and eight ways to annoy every customer
 * at once came with them, so nothing sends until somebody turns it on —
 * one at a time, after testing each with the Send button on a real record.
 * A switch nobody has touched is off; there is no "default on" anywhere in
 * the chain.
 *
 * WHAT IT CHECKS FOR YOU. The three things that go wrong with WhatsApp all
 * look identical from the CRM — the message simply never arrives:
 *
 *   · the access token has expired (a temporary one lasts a day)
 *   · a template is still in review at Meta
 *   · a template's wording was edited and now takes a different number of
 *     blanks than the CRM fills
 *
 * So the panel asks Meta directly and says which, rather than leaving
 * somebody to discover it from a customer.
 */

const SETTINGS_KEY = "whatsapp";

interface WhatsAppSettings {
  auto?: Record<string, boolean>;
  alertEmail?: string;
}

type MetaState = "checking" | "unreachable" | "answered";

/**
 * What to say under a template's name about where it stands at Meta.
 *
 * ── THE SENTENCE THIS REPLACES ───────────────────────────────────────
 *
 * It read "Neither {metaName} nor {legacyName} is ready at Meta" whenever
 * neither was approved — and it was WRONG TWICE over when Meta could not be
 * reached at all.
 *
 *   IT ASSERTED SOMETHING NOBODY HAD CHECKED. A failed connection is not an
 *   unapproved template. Telling somebody their message is not ready at
 *   Meta, when the truth is that Meta was never asked, sends them into the
 *   WhatsApp Manager hunting for a problem that may not exist.
 *
 *   AND IT PRINTED TWO EMPTY GAPS. The rows shown while Meta is unreachable
 *   carry no names — the `_v2` name is derived on the server — so the
 *   sentence rendered as "Neither  nor  is ready at Meta.", which reads as
 *   a broken screen and undermines everything else on it.
 *
 * So the three states are now distinct, and a name is never printed as an
 * empty <code> box.
 */
function templateNote(t: WhatsAppTemplateStatus, state: MetaState) {
  if (state === "checking") return <>Asking Meta what it holds for this message…</>;
  if (state === "unreachable") {
    /* SHORT, because it repeats on every row. The Connection card above
       says once, at length, that the check failed; what this line has to do
       is stop the row ASSERTING that the message is not ready. */
    return <>Not known — Meta could not be reached.</>;
  }
  if (t.approved) {
    return <>Sending as <code>{t.metaName}</code>{t.carriesPdf ? ", with the quotation PDF attached" : ""}.</>;
  }
  if (t.legacyApproved) {
    return <><code>{t.metaName}</code> is not approved yet — sending <code>{t.legacyName}</code> for now{t.carriesPdf ? ", without the PDF" : ""}.</>;
  }
  /* Meta answered and has neither. Name them when they are known, because
     that is what somebody types into the WhatsApp Manager to find them. */
  if (t.metaName || t.legacyName) {
    return <>Neither <code>{t.metaName || t.name}</code> nor <code>{t.legacyName || t.name}</code> is ready at Meta.</>;
  }
  return <>Meta does not have this message approved under either name.</>;
}

export function WhatsAppPanel({
  settings, canEdit, companyId, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  companyId: string | null;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const toast = useToast();
  const stored = (settings[SETTINGS_KEY] ?? {}) as WhatsAppSettings;
  const auto = stored.auto ?? {};

  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [alertEmail, setAlertEmail] = useState(stored.alertEmail ?? "");

  useEffect(() => {
    let live = true;
    setChecking(true);
    void whatsappStatus(companyId)
      .then((s) => { if (live) setStatus(s); })
      .catch(() => { if (live) setStatus(null); })
      .finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [companyId]);

  const save = (next: WhatsAppSettings) => {
    onChange({ ...settings, [SETTINGS_KEY]: { ...stored, ...next } });
  };

  const toggle = (key: string, on: boolean) => {
    save({ auto: { ...auto, [key]: on } });
  };

  /* WHAT WE ACTUALLY KNOW about Meta, which is not the same as what Meta
     holds. Separating "still asking" from "could not ask" from "asked and
     this is the answer" is the whole point — see templateNote. */
  const metaState: MetaState = checking ? "checking" : status ? "answered" : "unreachable";

  const webhookUrl = fnUrl("whatsapp-webhook");
  const anyOn = Object.values(auto).some((v) => v === true);

  return (
    <div className="stack-wide">
      {/* ── is it working at all ─────────────────────────────────── */}
      <Card title="Connection">
        {checking ? (
          <div className="muted">Checking with Meta…</div>
        ) : !status ? (
          <div className="notice notice-warn">
            Could not check the WhatsApp connection. The switches below still work; the messages will start
            going out as soon as the connection is sound.
          </div>
        ) : (
          <div className="stack">
            <div className="row-tight wrap">
              <Chip tone={status.configured ? "good" : "bad"}>
                {status.configured ? "Connected to Meta" : "Not connected"}
              </Chip>
              <Chip tone={status.verifyTokenSet ? "good" : "warn"}>
                {status.verifyTokenSet ? "Replies can be received" : "Replies not set up"}
              </Chip>
              {status.signatureChecked ? <Chip tone="good">Payloads signature-checked</Chip> : null}
            </div>
            {status.error ? <div className="notice notice-warn">{status.error}</div> : null}
            {!status.verifyTokenSet ? (
              <div className="notice">
                <span>
                  <strong>To receive replies</strong>, an admin adds <code>WHATSAPP_VERIFY_TOKEN</code> in Azure
                  (any phrase you invent), then enters this address and the same phrase in Meta → WhatsApp →
                  Configuration → Webhook:
                  <div style={{ marginTop: 8 }}><code>{webhookUrl}</code></div>
                </span>
              </div>
            ) : null}
          </div>
        )}
      </Card>

      {/* ── the eight switches ───────────────────────────────────── */}
      <Card
        title="Automatic messages"
        actions={anyOn ? <Chip tone="good">{Object.values(auto).filter(Boolean).length} on</Chip> : <Chip>all off</Chip>}
      >
        <div className="stack">
          {/* ONE CHILD. `.notice` is a flex row, so every element inside it
              becomes a column — a sentence with two bold phrases in it came
              out as three columns of broken text. The span keeps it a
              paragraph. */}
          <div className="notice">
            <span>
              Each of these sends by itself, to customers who have ticked <strong>WhatsApp updates allowed</strong> on
              their record. Everything starts off. Turn one on, watch it for a day, then turn on the next.
              The <strong>Send WhatsApp</strong> button on a quotation, order or invoice always works whatever is
              set here — these switches only decide what happens with nobody watching.
            </span>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 70 }}>On</th>
                  <th>Message</th>
                  <th>When it goes</th>
                  <th>Approved by Meta</th>
                </tr>
              </thead>
              <tbody>
                {(status?.templates ?? FALLBACK_ROWS).map((t) => (
                  <tr key={t.name}>
                    <td>
                      <input
                        type="checkbox"
                        checked={auto[t.autoKey] === true}
                        disabled={!canEdit}
                        onChange={(e) => toggle(t.autoKey, e.target.checked)}
                        aria-label={`Send “${t.label}” automatically`}
                      />
                    </td>
                    <td>
                      <div><strong>{t.label}</strong></div>
                      {/* WHICH NAME IS ACTUALLY GOING OUT. The templates were
                          resubmitted to Meta as "_v2" and each is sent under
                          that name as soon as Meta has it, falling back to
                          the old one until then — with nothing for anybody
                          to switch over. This line is how that is visible. */}
                      <div className="field-hint">{templateNote(t, metaState)}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{t.name}</div>
                    </td>
                    <td className="muted">
                      <div>{t.when}</div>
                      {/* WHAT THE FOOTER AT META SHOULD SAY. The CRM cannot
                          write it there — Meta holds the wording — so it is
                          shown here to be copied into the WhatsApp Manager.
                          A footer carries no blanks, so adding it cannot
                          change the count this CRM fills and cannot stop the
                          message sending. */}
                      {t.footer ? (
                        <div className="field-hint" style={{ marginTop: 6 }}>
                          Footer: <code>{t.footer}</code>
                        </div>
                      ) : null}
                    </td>
                    <td>
                      {!status ? <span className="muted">—</span>
                        : t.approved ? <Chip tone="good">ready</Chip>
                          : <span><Chip tone="warn">not ready</Chip> <span className="muted">{t.problem}</span></span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {status && status.templates.some((t) => !t.approved) ? (
            <div className="notice notice-warn">
              A message that is not ready will not be sent, whatever its switch says — it would be refused by
              WhatsApp. Nothing else stops working because of it.
            </div>
          ) : null}
        </div>
      </Card>

      {/* ── replies ──────────────────────────────────────────────── */}
      <Card title="When a customer replies">
        <div className="stack">
          <div className="notice">
            <span>
              The WhatsApp number answers through this CRM, not on a phone — replies appear in
              <strong> WhatsApp Inbox</strong>, and an email goes out so nobody has to watch the screen.
            </span>
          </div>
          <Field
            label="Email the alert to"
            hint="Leave empty to use abhinav.jain@techzoidtechnologies.com."
          >
            <Input
              type="email"
              value={alertEmail}
              disabled={!canEdit}
              placeholder="abhinav.jain@techzoidtechnologies.com"
              onChange={(e) => setAlertEmail(e.target.value)}
              onBlur={() => {
                const clean = alertEmail.trim();
                if (clean === (stored.alertEmail ?? "")) return;
                save({ alertEmail: clean });
                toast(clean ? `Reply alerts will go to ${clean}` : "Reply alerts will go to the default address", "good");
              }}
            />
          </Field>
          <Field label="The address Meta calls" hint="Enter this in Meta → WhatsApp → Configuration → Webhook.">
            <Input value={webhookUrl} readOnly onFocus={(e) => e.currentTarget.select()} />
          </Field>
        </div>
      </Card>
    </div>
  );
}

/* Shown before the check comes back, so the switches are usable even when
   Meta cannot be reached — somebody setting this up offline can still
   decide what they want on. */
/* THE FOOTER EVERY APPROVED MESSAGE SHOULD CARRY.
   A DELIBERATE SECOND COPY of FOOTER_NOTICE / FOOTER_REPLY in
   netlify/lib/whatsappTemplates.mjs: the real one is server JavaScript and
   this is the browser. whatsappTemplates.test.mjs reads this file and fails
   if a word moves in one and not the other — the same arrangement as the
   automatic-email line. */
const FOOTER_NOTICE = "Automated message. No reply needed — ask your salesperson.";
const FOOTER_REPLY = "Automated message. Reply here or ask your salesperson.";

/* ONE ROW PER SWITCH, WHICH IS NOT ONE ROW PER TEMPLATE.
   Missing here on purpose: the manual messages (the tax invoice, the
   receipt, the review request), which have no switch to show; and the
   three _fx halves, which share their rupee twin's switch because
   turning on "payment due reminders" is one decision and the invoice's
   currency decides which of the pair goes out. A row for each half would
   put two identical-looking switches in Settings governing one key.
   whatsappTemplates.test.mjs allows a template to have no row here, and
   checks the footer of every row that does exist. */
const FALLBACK_ROWS: WhatsAppTemplateStatus[] = [
  { name: "quotation_sent", label: "Quotation sent", when: "A quotation is emailed to the customer", autoKey: "quotationSent", blanks: 4, approved: false, problem: "", footer: FOOTER_REPLY },
  { name: "quotation_followup", label: "Quotation follow-up", when: "A quotation has had no answer for three days", autoKey: "quotationFollowup", blanks: 4, approved: false, problem: "", footer: FOOTER_REPLY },
  { name: "order_delivered", label: "Order delivered", when: "An order is marked delivered", autoKey: "orderDelivered", blanks: 4, approved: false, problem: "", footer: FOOTER_NOTICE },
  { name: "licence_delivered", label: "Licence keys sent", when: "Licence keys are marked as sent", autoKey: "licenceDelivered", blanks: 4, approved: false, problem: "", footer: FOOTER_NOTICE },
  { name: "payment_due_reminder", label: "Payment due in 3 days", when: "Three days before an invoice falls due", autoKey: "paymentDue", blanks: 4, approved: false, problem: "", footer: FOOTER_REPLY },
  { name: "payment_overdue_reminder", label: "Payment overdue", when: "1, 7, 15 and 30 days overdue, then no more", autoKey: "paymentOverdue", blanks: 5, approved: false, problem: "", footer: FOOTER_REPLY },
  { name: "payment_received", label: "Payment received", when: "A payment is recorded", autoKey: "paymentReceived", blanks: 3, approved: false, problem: "", footer: FOOTER_NOTICE },
  { name: "renewal_reminder", label: "Renewal reminder", when: "60, 30 and 7 days before a subscription renews", autoKey: "renewalReminder", blanks: 3, approved: false, problem: "", footer: FOOTER_REPLY },
];
