import { useMemo, useState } from "react";
import { Button, Card, Field, Input, Textarea } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import {
  DEFAULT_TEMPLATE, renderFeedbackEmail, type FeedbackTemplate,
} from "../../domain/feedback/template";

/**
 * The wording of the review request, where an Admin can change it.
 *
 * SEEDED, NOT HARDCODED. The text the business supplied is the default and
 * stays in the code as the fallback, so a workspace that has never opened
 * this screen still sends the right message and an Admin who clears the
 * box gets it back rather than sending nothing.
 *
 * THE PREVIEW IS BUILT BY THE RENDERER THAT BUILDS THE MESSAGE, with
 * sample details standing in for a real customer's. An Admin editing the
 * wording should see what their edit does to the email, not a description
 * of what it might do — and the placeholders are the part most likely to
 * be typed wrongly.
 *
 * READ-ONLY FOR EVERYONE ELSE. `canEdit` is Admin here, the same gate the
 * other panels on this screen use. The message goes out over the whole
 * company's name; who may rewrite it is not the same question as who may
 * send it, and the business asked for exactly this split.
 */
export function FeedbackTemplatePanel({
  settings, canEdit, onChange,
}: {
  settings: Record<string, unknown>;
  canEdit: boolean;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const toast = useToast();
  const stored = (settings["feedbackTemplate"] ?? {}) as Partial<FeedbackTemplate>;

  const [subject, setSubject] = useState(String(stored.subject ?? DEFAULT_TEMPLATE.subject));
  const [body, setBody] = useState(String(stored.body ?? DEFAULT_TEMPLATE.body));

  const preview = useMemo(
    () => renderFeedbackEmail(
      { subject, body },
      /* Invented, and obviously so: an Admin reading this should not
         wonder whether they are looking at a real customer's details. */
      { contact: "Priya Nair", company: "Ridgeway Components", product: "Microsoft 365" },
    ),
    [subject, body],
  );

  const missing = ["{Name}", "{Company}", "{product}"].filter((p) => !body.includes(p));

  const save = () => {
    onChange({ ...settings, feedbackTemplate: { subject: subject.trim(), body: body.trim() } });
    toast("Review request wording saved.", "good");
  };

  const reset = () => {
    setSubject(DEFAULT_TEMPLATE.subject);
    setBody(DEFAULT_TEMPLATE.body);
  };

  return (
    <Card title="Review request">
      <div className="stack">
        <p className="field-hint" style={{ marginTop: 0 }}>
          Sent from the Customers screen when somebody asks a customer for a Google or
          Trustpilot review. Anyone signed in can send it; only an admin can change the wording.
        </p>

        <Field label="Subject">
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!canEdit} aria-label="Subject" />
        </Field>

        <Field
          label="Message"
          hint="{Name} is the contact's first name, {Company} the customer's company, {product} what they bought. Any line written as “Google: https://…” becomes a button."
        >
          <Textarea rows={16} value={body} onChange={(e) => setBody(e.target.value)} disabled={!canEdit} aria-label="Message" />
        </Field>

        {/* A PLACEHOLDER DELETED BY ACCIDENT is the likeliest way to break
            this, and it breaks quietly: the message still sends, just
            without the customer's name in it. */}
        {missing.length > 0 ? (
          <div className="notice notice-warn" role="status">
            <strong>{missing.join(", ")} {missing.length === 1 ? "is" : "are"} no longer in the message.</strong>{" "}
            It will still send, but without that detail.
          </div>
        ) : null}

        <Field label="Preview — with sample details in place of a real customer's">
          <div className="mail-preview">
            <div className="mail-preview-subject"><strong>Subject:</strong> {preview.subject}</div>
            <div className="mail-preview-body">{preview.text}</div>
          </div>
        </Field>

        {canEdit ? (
          <div className="row-tight">
            <Button tone="primary" onClick={save}>Save wording</Button>
            <Button tone="quiet" onClick={reset}>Restore the original</Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
