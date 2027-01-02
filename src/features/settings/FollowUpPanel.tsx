import { useEffect, useState } from "react";
import { Button, Card, Field, Input, Select } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { FollowUpDoctor } from "./FollowUpDoctor";
import { IntegrationError, type IntegrationsApi } from "../../integrations/api";
import {
  DEFAULT_FOLLOWUP_STEPS, MAX_STEP_DAYS, MAX_STEPS, MIN_STEP_DAYS, readSteps, TONE_LABELS,
  type FollowUpStep, type FollowUpTone,
} from "../../domain/followups/followups";
import { DEFAULT_TEMPLATE_NAMES, TEMPLATE_SETTING } from "../../domain/integrations/interakt";
import { fnUrl } from "../../data/functions";
import { mySendingAccounts } from "../../data/outreach";

/** Where the From and Cc choices live. Must match KEY in
 *  netlify/lib/followupSender.mjs, which is what reads them. */
const SENDER_KEY = "followups";

/** The address follow-ups leave from unless this company changes it.
 *  Must match DEFAULT_FROM in netlify/lib/followupSender.mjs, which is what
 *  actually decides — this copy only fills the box on screen. */
const DEFAULT_FROM = "sales@techzoidtechnologies.com";

interface FollowUpSender {
  /** Absent means DEFAULT_FROM; "" means each agent's own mailbox. */
  fromAddress?: string;
  /** A connected shared mailbox to send through, which beats fromAddress. */
  sendFromAccountId?: string;
  /** Absent means yes. */
  ccAgent?: boolean;
  /** Absent means the company's own address; "" means nobody. */
  ccAdmin?: string;
}

/**
 * When a sent quotation gets chased, and how the chaser reads.
 *
 * Every row here is an email that will leave this company with nobody
 * watching, so the panel is written to be read by somebody deciding whether
 * to let that happen — what goes out, on which day, and what stops it —
 * rather than as a form with a Save button.
 */
export function FollowUpPanel({
  settings, canEdit, api, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  api?: IntegrationsApi;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const toast = useToast();
  const [callbackKey, setCallbackKey] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState("");


  const makeKey = async () => {
    if (!api) return;
    setKeyError(""); setKeyBusy(true);
    try {
      setCallbackKey(await api.regenerateWebhookSecret("whatsapp"));
    } catch (err) {
      setKeyError(err instanceof IntegrationError ? err.message : "Couldn't generate a callback URL.");
    }
    setKeyBusy(false);
  };
  const on = settings["autoFollowUps"] !== false;
  const steps = readSteps(settings["followUpSteps"]);

  /* The From and Cc block. Kept under its own key rather than loose on the
     settings row, because the server reads it as one — see KEY in
     netlify/lib/followupSender.mjs. */
  const sender = (settings[SENDER_KEY] ?? {}) as FollowUpSender;
  const fromAddress = sender.fromAddress === undefined ? DEFAULT_FROM : sender.fromAddress;

  /* The company's connected mailboxes — sales@, accounts@. Sending through
     one of these keeps the whole thing inside Microsoft, which a typed
     address cannot: see the note at the top of followupSender.mjs. */
  const [mailboxes, setMailboxes] = useState<{ id: string; email: string }[]>([]);
  useEffect(() => {
    mySendingAccounts()
      .then((rows) => setMailboxes(rows.map((r) => ({ id: r.id, email: r.email }))))
      .catch(() => setMailboxes([]));
  }, []);
  const saveSender = (next: FollowUpSender) =>
    onChange({ ...settings, [SENDER_KEY]: { ...sender, ...next } });

  const write = (patch: Record<string, unknown>) => onChange({ ...settings, ...patch });

  const setAt = (i: number, patch: Partial<FollowUpStep>) =>
    write({ followUpSteps: steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  return (
    <div className="stack">
      <Card title="Automatic follow-ups">
        <p className="field-hint" style={{ marginTop: 0 }}>
          When a quotation or proforma is emailed from this CRM, the send dialog offers to schedule
          these. They go out on their own, from the salesperson's own mailbox where one is connected.
        </p>

        <label className="row-tight" style={{ cursor: canEdit ? "pointer" : "default" }}>
          <input
            type="checkbox"
            checked={on}
            disabled={!canEdit}
            onChange={(e) => write({ autoFollowUps: e.target.checked })}
          />
          <span>Offer to follow up automatically when a quotation is sent</span>
        </label>

        {/* Said here rather than left to be discovered, because it is the one
            thing about this feature that can embarrass somebody in front of a
            customer. */}
        <div className="notice">
          <span>
            <strong>What stops a sequence.</strong> Marking the quotation Accepted, Rejected or
            Expired stops it, and so does its validity date passing. Anyone looking at the document
            can stop it from there. <strong>A customer replying does not stop it</strong> — this CRM
            can send email but cannot read your mailbox, so a reply is invisible to it. Mark the
            quotation, or press Stop, when a customer comes back to you.
          </span>
        </div>
      </Card>

      {/* WHO THE CHASER COMES FROM. A sibling of the same block on the
          Renewals tab, and deliberately worded the same way: both are
          automatic mail, and a company that made a decision about one
          usually wants it for the other. What decides is
          netlify/lib/followupSender.mjs. */}
      <Card title="Who it comes from">
        <div className="stack">
          <Field
            label="Send every follow-up from"
            hint={sender.sendFromAccountId
              ? "Sent through this mailbox in Microsoft 365, so the copy lands in its own Sent Items."
              : "A connected mailbox is the better answer if you have one — a typed address cannot go through Microsoft 365."}
          >
            {/* ONE QUESTION, TWO KINDS OF ANSWER, and they are not equal.
                A connected mailbox sends through Microsoft as itself: the
                From really is that address, a copy lands in its Sent
                Items, and no outside service is involved. A typed address
                cannot do that — Microsoft only sends as the mailbox that
                signed in — so it has to go out through the fallback
                provider, which has to be configured and working. */}
            <Select
              value={sender.sendFromAccountId ? `box:${sender.sendFromAccountId}` : "typed"}
              disabled={!canEdit}
              onChange={(e) => {
                const v = e.target.value;
                saveSender(v.startsWith("box:")
                  ? { sendFromAccountId: v.slice(4) }
                  : { sendFromAccountId: "" });
              }}
            >
              {mailboxes.length > 0 && (
                <optgroup label="A connected mailbox — through Microsoft 365">
                  {mailboxes.map((m) => <option key={m.id} value={`box:${m.id}`}>{m.email}</option>)}
                </optgroup>
              )}
              <optgroup label="Or type an address — through the fallback provider">
                <option value="typed">{fromAddress || "the agent's own mailbox"}</option>
              </optgroup>
            </Select>
          </Field>

          {mailboxes.length === 0 ? (
            <div className="field-hint">
              No shared mailbox is connected yet. Connecting <strong>sales@</strong> in
              Settings &rarr; Integrations lets follow-ups go out as that address through
              Microsoft 365, with a copy in its Sent Items and nothing relying on an
              outside provider.
            </div>
          ) : null}

          {!sender.sendFromAccountId ? (
            <Field
              label="Address to send from"
              hint="Must be on a domain your email provider has verified, or the send is refused. Clear it to send each one from the agent's own mailbox instead."
            >
              <Input
                value={fromAddress}
                disabled={!canEdit}
                placeholder={DEFAULT_FROM}
                onChange={(e) => saveSender({ fromAddress: e.target.value })}
              />
            </Field>
          ) : null}

          <div className="field-hint">
            A chaser is sent days later by a scheduler, not by the person who wrote the quotation,
            so it leaves from one address however many salespeople there are. A reply still reaches
            the right person: <strong>Reply-To carries the agent&rsquo;s own address</strong>, and
            they are on the Cc as well.
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={sender.ccAgent !== false}
              disabled={!canEdit}
              onChange={(e) => saveSender({ ccAgent: e.target.checked })}
            />
            <span>
              <strong>Copy the agent</strong>
              <div className="field-hint">
                The salesperson who owns the quotation is copied on every chaser sent for it.
              </div>
            </span>
          </label>

          <Field
            label="Also copy"
            hint="Left empty, your company address is used. Clear it and save to copy nobody."
          >
            <Input
              value={sender.ccAdmin ?? ""}
              disabled={!canEdit}
              placeholder="manager@yourcompany.com"
              onChange={(e) => saveSender({ ccAdmin: e.target.value })}
            />
          </Field>

          {/* THE TWO THINGS SOMEBODY SETTING THIS SHOULD KNOW. */}
          <div className="notice">
            <span>
              Both go in <strong>Cc, which the customer can see</strong> — and a Reply-all reaches
              them. That is the right shape for showing a customer who is across their enquiry, and
              the wrong one for a quiet internal copy.
            </span>
          </div>
          <div className="notice">
            <span>
              While a From address is set here, follow-ups go out through the company&rsquo;s own
              mail service rather than the agent&rsquo;s Microsoft mailbox — Microsoft can only send
              as the mailbox it signed in with. So they will{" "}
              <strong>not appear in anyone&rsquo;s Sent Items</strong>. They are still listed
              against the quotation, which is where anybody looks for them.
            </span>
          </div>
        </div>
      </Card>

      <Card title="WhatsApp">
        <p className="field-hint" style={{ marginTop: 0 }}>
          Follow-ups can go by WhatsApp as well as by email, through the Sender relay. A chaser arrives days
          after the last message, which is outside the 24-hour window where WhatsApp allows free text —
          so each one is sent as a <strong>template approved by Meta in advance</strong>. The wording lives
          on the WhatsApp account, not here; what goes below is the name each template was approved under.
        </p>

        <div className="notice">
          <span>
            <strong>Every template takes the same three placeholders, in this order:</strong>{" "}
            <code>{"{{1}}"}</code> who it is addressed to, <code>{"{{2}}"}</code> the quotation number,{" "}
            <code>{"{{3}}"}</code> a date — the validity date on the last one, the quotation date on the
            others. Register them on the WhatsApp account with exactly three variables, or the send is refused.
          </span>
        </div>

        {/* THE ONE PLACE THE CRM CANNOT ADD THE LINE ITSELF. Every automatic
            email it sends says so at the foot — see
            domain/integrations/automated.ts — but a WhatsApp template's
            words are Meta's, approved in advance, and nothing in this code
            can add a sentence to them. So the sentence has to be in the
            template, and this is where somebody would look for that. */}
        <div className="notice notice-warn">
          <span>
            <strong>Put a line in each template saying it is automatic.</strong> Every automatic email
            this CRM sends carries one; a WhatsApp template's words are approved by Meta in advance and
            nothing here can add to them, so it has to be written into the template itself. Wording that
            works: <em>"This is an automatic reminder — reply and a person will read it."</em>
          </span>
        </div>

        <div className="stack" style={{ marginTop: 12 }}>
          {(Object.keys(TONE_LABELS) as FollowUpTone[]).map((tone) => (
            <Field
              key={tone}
              label={`Template for "${TONE_LABELS[tone].name}"`}
              hint={`${TONE_LABELS[tone].what} Blank uses "${DEFAULT_TEMPLATE_NAMES[tone]}".`}
            >
              <Input
                className="mono"
                value={String(settings[TEMPLATE_SETTING[tone]] ?? "")}
                disabled={!canEdit}
                placeholder={DEFAULT_TEMPLATE_NAMES[tone]}
                onChange={(e) => write({ [TEMPLATE_SETTING[tone]]: e.target.value })}
              />
            </Field>
          ))}
        </div>

        {/* ── delivery status, which now arrives on its own ── */}
        <div style={{ marginTop: 18, borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
          <span className="eyebrow">Delivery status</span>
          <p className="field-hint" style={{ marginTop: 4 }}>
            Nothing to set up. Sending only means the message left this company; whether WhatsApp delivered
            it arrives later, on the WhatsApp webhook, and each follow-up moves to Delivered, Read, or why
            it failed on its own. A message that never moves past Sent is worth asking about.
          </p>

          {callbackKey ? (
            <div className="notice notice-good" style={{ marginTop: 10 }}>
              <span>
                <strong>Copy this now — it is shown once.</strong> The legacy status callback, kept for a
                provider this company no longer uses. Delivery status arrives without it:
                <br />
                <code className="mono" style={{ wordBreak: "break-all" }}>
                  {`${fnUrl("whatsapp-status")}?k=${callbackKey}`}
                </code>
                <br />
                The key in that address is the whole credential, because the provider it was built for did
                not sign its webhooks. Treat it like a password, and generate another if it is ever pasted
                somewhere it should not be.
              </span>
            </div>
          ) : null}

          {canEdit ? (
            <Button
              size="sm"
              tone={callbackKey ? "quiet" : "default"}
              disabled={keyBusy || !api}
              onClick={() => void makeKey()}
            >
              {keyBusy ? "Generating…" : callbackKey ? "Generate another" : "Generate the callback URL"}
            </Button>
          ) : (
            <p className="field-hint">An admin can generate this.</p>
          )}

          {keyError ? <div className="notice notice-bad" style={{ marginTop: 8 }}><span>{keyError}</span></div> : null}
        </div>

        <p className="field-hint" style={{ marginBottom: 0, marginTop: 14 }}>
          A customer is only messaged where they have agreed to it — the tick on their record, or on the
          registration form. Without it the WhatsApp option is switched off for that customer, whatever is
          set here.
        </p>
      </Card>

      <Card
        title="The sequence"
        actions={
          canEdit ? (
            <span className="row-tight">
              <Button
                size="sm"
                tone="quiet"
                onClick={() => { write({ followUpSteps: [...DEFAULT_FOLLOWUP_STEPS] }); toast("Sequence reset.", "good"); }}
              >
                Reset
              </Button>
              <Button
                size="sm"
                tone="default"
                disabled={steps.length >= MAX_STEPS}
                onClick={() => write({
                  followUpSteps: [...steps, { afterDays: Math.min((steps[steps.length - 1]?.afterDays ?? 0) + 7, MAX_STEP_DAYS), tone: "check" }],
                })}
              >
                Add a step
              </Button>
            </span>
          ) : null
        }
      >
        <p className="field-hint" style={{ marginTop: 0 }}>
          Days are counted from the day the quotation is emailed. A step that would land after the
          quotation's last valid day is dropped rather than moved — a chaser arriving after validity
          asks the customer to accept something that has expired.
        </p>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th style={{ width: 140 }}>Days after</th><th>Reads as</th><th /></tr>
            </thead>
            <tbody>
              {steps.map((step, i) => (
                <tr key={i}>
                  <td data-head>
                    <Field label="">
                      <Input
                        numeric
                        value={String(step.afterDays)}
                        disabled={!canEdit}
                        onChange={(e) => setAt(i, { afterDays: Number(e.target.value) || MIN_STEP_DAYS })}
                      />
                    </Field>
                  </td>
                  <td data-label="Reads as">
                    <Field label="" hint={TONE_LABELS[step.tone].what}>
                      <Select
                        value={step.tone}
                        disabled={!canEdit}
                        onChange={(e) => setAt(i, { tone: e.target.value as FollowUpTone })}
                      >
                        {(Object.keys(TONE_LABELS) as FollowUpTone[]).map((t) => (
                          <option key={t} value={t}>{TONE_LABELS[t].name}</option>
                        ))}
                      </Select>
                    </Field>
                  </td>
                  <td data-actions>
                    {canEdit ? (
                      <Button
                        size="sm"
                        tone="danger"
                        onClick={() => write({ followUpSteps: steps.filter((_, j) => j !== i) })}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="field-hint" style={{ marginBottom: 0 }}>
          Up to {MAX_STEPS} steps, between {MIN_STEP_DAYS} and {MAX_STEP_DAYS} days. Two steps on the
          same day would send one customer two emails in a morning, so only the first is kept.
        </p>
            <FollowUpDoctor />
</Card>
    </div>
  );
}
