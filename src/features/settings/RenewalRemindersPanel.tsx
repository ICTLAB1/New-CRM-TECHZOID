import { Card, Chip, Field, Input } from "../../components/primitives";
import { sampleEmail } from "../../domain/edition";

/**
 * Renewal reminders: whether the CRM tells customers their licences are
 * running out, and how.
 *
 * ── WHY TWO SWITCHES AND NOT ONE ─────────────────────────────────────
 *
 * Email and WhatsApp fail differently and are trusted differently. Email
 * needs a connected mailbox and an address on the customer; WhatsApp needs
 * Meta's approval of the wording and the customer's own consent tick. A
 * single switch would mean turning on the one that is ready in order to get
 * the one that is not — or, worse, discovering that half the feature was
 * silently doing nothing.
 *
 * BOTH START OFF, like every other automatic message in this product. A CRM
 * that begins emailing a customer's whole licence estate the morning it is
 * deployed is not a feature, and the first thing anybody would know about it
 * is a customer asking why.
 *
 * ── THE THIRD SWITCH IS DIFFERENT ────────────────────────────────────
 *
 * The account owner's note is ON unless switched off, because it goes to our
 * own staff about their own accounts — and the reason the business asked for
 * this at all is that renewals were being missed. Telling the salesperson is
 * half the feature, and it is also the only way anybody sees a reminder that
 * could NOT be sent.
 */

const SETTINGS_KEY = "renewals";

/* THE STEPS, SPELLED OUT FOR A PERSON. The job's own list lives in
   netlify/lib/renewalSchedule.mjs, which this cannot import — it is server
   JavaScript and this is the browser. renewalSchedule.test.mjs reads this
   file and fails if the two stop naming the same days, so changing the
   steps there forces this sentence to be changed too. */
const STEPS_SENTENCE = "60, 30 and 7 days before the term ends";

interface RenewalSettings {
  emailOn?: boolean;
  whatsappOn?: boolean;
  ownerDigestOn?: boolean;
  /** Send from a no-reply address, with replies pointed at the account
   *  owner. See netlify/lib/renewalSender.mjs, which is what decides. */
  fromNoReply?: boolean;
  noReplyAddress?: string;
}

export function RenewalRemindersPanel({
  settings, canEdit, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const stored = (settings[SETTINGS_KEY] ?? {}) as RenewalSettings;
  const emailOn = stored.emailOn === true;
  const whatsappOn = stored.whatsappOn === true;
  /* Absent means on, for this one only. */
  const ownerDigestOn = stored.ownerDigestOn !== false;
  const fromNoReply = stored.fromNoReply === true;

  const save = (next: RenewalSettings) => {
    onChange({ ...settings, [SETTINGS_KEY]: { ...stored, ...next } });
  };

  const anyOn = emailOn || whatsappOn;

  return (
    <div className="stack-wide">
      <Card
        title="Renewal reminders"
        actions={anyOn
          ? <Chip tone="good">{[emailOn && "email", whatsappOn && "WhatsApp"].filter(Boolean).join(" + ")}</Chip>
          : <Chip>off</Chip>}
      >
        <div className="stack">
          {/* ONE CHILD inside .notice: it is a flex row, so each element in
              it becomes a column and a sentence with bold phrases comes out
              as broken columns of text. */}
          <div className="notice">
            <span>
              When a subscription is approaching the end of its term, the CRM can tell the customer
              — <strong>{STEPS_SENTENCE}</strong>. Each reminder goes out once, on that day only, so a
              customer hears three times rather than every morning. The two customer reminders below both
              start off; turn one on, watch it for a day, then turn on the other.
            </span>
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={emailOn}
              disabled={!canEdit}
              onChange={(e) => save({ emailOn: e.target.checked })}
            />
            <span>
              <strong>Email the customer</strong>
              <div className="field-hint">
                Sent from the same mailbox as the payment reminders. A customer with no email address on
                their record is skipped, and the account owner is told which.
              </div>
            </span>
          </label>

          {/* WHO IT COMES FROM. Only meaningful while the email switch is
              on, so it is nested under it rather than sitting beside it as
              a third equal choice. */}
          {emailOn ? (
            <div style={{ paddingLeft: 28 }}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={fromNoReply}
                  disabled={!canEdit}
                  onChange={(e) => save({ fromNoReply: e.target.checked })}
                />
                <span>
                  <strong>Send from a no-reply address</strong>
                  <div className="field-hint">
                    The reminder is automatic, and this says so on its face. Replies still reach a
                    person: <strong>Reply-To carries the account owner&rsquo;s own address</strong>, because
                    the email asks the customer to reply and a reminder nobody can answer loses the
                    renewal in the one case where they said yes. An owner with no address on file is
                    sent from their mailbox as usual rather than from nowhere.
                  </div>
                </span>
              </label>
              {fromNoReply ? (
                <div style={{ marginTop: 8, maxWidth: 360 }}>
                  <Field
                    label="No-reply address"
                    hint="Must be on a domain your email provider has verified, or the send is refused. Leave empty to use the default."
                  >
                    <Input
                      value={stored.noReplyAddress ?? ""}
                      disabled={!canEdit}
                      placeholder={sampleEmail("no-reply", "no-reply@techzoidtechnologies.com")}
                      onChange={(e) => save({ noReplyAddress: e.target.value })}
                    />
                  </Field>
                </div>
              ) : null}
            </div>
          ) : null}

          <label className="check">
            <input
              type="checkbox"
              checked={whatsappOn}
              disabled={!canEdit}
              onChange={(e) => save({ whatsappOn: e.target.checked })}
            />
            <span>
              <strong>WhatsApp the customer</strong>
              <div className="field-hint">
                Only to customers who have ticked <strong>WhatsApp updates allowed</strong> on their record,
                and only while <strong>Renewal reminder</strong> is also on under Settings → WhatsApp. Both
                have to be on: this switch is the company deciding to use WhatsApp for renewals at all, and
                that one is the approved message itself.
              </div>
            </span>
          </label>

          <label className="check">
            <input
              type="checkbox"
              checked={ownerDigestOn}
              disabled={!canEdit}
              onChange={(e) => save({ ownerDigestOn: e.target.checked })}
            />
            <span>
              <strong>Tell the account owner each morning</strong>
              <div className="field-hint">
                One email listing that owner&rsquo;s renewals reminded today, soonest first — and any that
                could <em>not</em> be reminded, with the reason. Nothing is sent on a morning when nothing
                was due. This is the only place a reminder that failed becomes visible, so it is on unless
                you turn it off.
              </div>
            </span>
          </label>

          {!anyOn ? (
            <div className="notice">
              <span>
                Nothing is being sent to customers. Renewals still appear on the Renewals screen as they
                always did — these switches only decide what happens with nobody watching.
              </span>
            </div>
          ) : null}
        </div>
      </Card>

      <Card title="What the customer is told">
        <div className="stack">
          <div className="field-hint">
            The reminder names the product, how many licences and the date the current term ends, and asks
            whether to quote the renewal.
          </div>
          {/* WHY THIS CARD EXISTS. Somebody turning on an automatic message
              to their own customers should be able to see what it will not
              say without reading the server code. Each of these is enforced
              by a test in netlify/lib/renewalMessages.test.mjs. */}
          <div className="notice">
            <span>
              It deliberately carries <strong>no price</strong> — a renewal is priced by a person, and the
              figure on the record is what the customer paid last time. It carries <strong>no bank
              details</strong>, because nothing is owed yet, and it is <strong>not an invoice</strong>, so a
              customer&rsquo;s accounts team cannot file it as one. It says plainly that it was sent
              automatically and that a reply reaches a person.
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}
