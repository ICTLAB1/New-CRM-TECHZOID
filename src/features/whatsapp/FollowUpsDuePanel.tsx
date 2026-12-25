import { useCallback, useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { Button } from "../../components/primitives";
import { fnPath, fnToken } from "../../data/functions";
import { SendWhatsAppDialog } from "./SendWhatsAppDialog";

/**
 * The WhatsApp follow-ups that are due today, as a list somebody can work.
 *
 * WHY THIS SCREEN EXISTS. The 10am job already knows what is due, but every
 * one of the switches that lets it send starts off, and most customers have
 * not ticked the consent box — so on a normal installation that job
 * correctly sends nothing, and nobody is told that four customers are three
 * days into an unanswered quotation. The work was being decided and then
 * thrown away. This is the same decision, shown to a person instead.
 *
 * IT ASKS THE SERVER, IT DOES NOT WORK IT OUT. The rules live in
 * whatsappDue.mjs, which the job walks too. A browser copy of "three days
 * after it went out" would be a second answer that could disagree with the
 * first, and the disagreement would show up as a chase sent twice.
 *
 * NOTHING SENDS FROM HERE WITHOUT A PREVIEW. Each row opens the same
 * SendWhatsAppDialog every other send goes through, so a person reads the
 * filled message before anybody's phone buzzes, and consent and the
 * once-a-day rule are checked where they are checked for every other path.
 */

interface DueRow {
  template: string;
  label: string;
  recordType: string;
  recordId: string;
  customerId: string;
  customer: string;
  number: string;
  why: string;
  dueOn: string;
  blocked: string;
}

export function FollowUpsDuePanel({ companyId }: { companyId: string | null }) {
  const [rows, setRows] = useState<DueRow[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [opened, setOpened] = useState<DueRow | null>(null);

  const load = useCallback(async () => {
    if (!companyId) { setRows([]); return; }
    try {
      const token = await fnToken();
      const resp = await fetch(fnPath("whatsapp-due"), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(String(body?.error ?? "The follow-ups could not be read."));
        setRows([]);
        return;
      }
      setError("");
      setRows(Array.isArray(body.rows) ? body.rows : []);
      setProblems(Array.isArray(body.problems) ? body.problems : []);
    } catch {
      /* A follow-ups list that cannot load must not look like an empty
         one: "nothing to chase today" is the single most misleading thing
         this screen could say. */
      setError("The follow-ups could not be read. Check your connection and try again.");
      setRows([]);
    }
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  if (rows === null) {
    return <p className="muted">Looking at what is due…</p>;
  }

  return (
    <section className="stack-wide">
      <div className="sec-head">
        <span className="sec-mark" data-tone="quote" aria-hidden="true">
          <MessageCircle size={18} />
        </span>
        <div className="sec-head-text">
          <h3>WhatsApp follow-ups due</h3>
          <p className="muted">
            What today’s reminders would be. Nothing is sent until you read it and press Send.
          </p>
        </div>
      </div>

      {error ? <p className="msg-bad">{error}</p> : null}

      {/* A TABLE THAT WOULD NOT READ IS SAID OUT LOUD, for the same reason:
          an empty list beneath a silent error reads as a quiet morning. */}
      {problems.map((p) => <p className="msg-warn" key={p}>{p}</p>)}

      {!error && rows.length === 0 ? (
        <p className="muted">Nothing is due today.</p>
      ) : null}

      {rows.length > 0 ? (
        <ul className="plain-list stack">
          {rows.map((row) => (
            <li className="due-row" key={`${row.template}:${row.recordId}`}>
              <div className="due-row-text">
                <strong>{row.customer || "Customer not named"}</strong>
                <span className="muted">
                  {row.label}
                  {row.number ? ` · ${row.number}` : ""}
                  {row.why ? ` · ${row.why}` : ""}
                </span>
              </div>
              {row.blocked ? (
                /* The row still shows. A follow-up that is due and cannot
                   be made is the thing somebody needs to fix, not the
                   thing to hide from them. */
                <span className="muted" title={row.blocked}>{row.blocked}</span>
              ) : (
                <Button tone="default" onClick={() => setOpened(row)}>
                  Review and send
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {opened ? (
        <SendWhatsAppDialog
          open
          onClose={() => setOpened(null)}
          companyId={companyId}
          templates={[opened.template]}
          recordType={opened.recordType}
          recordId={opened.recordId}
          customerId={opened.customerId}
          onSent={() => { setOpened(null); void load(); }}
        />
      ) : null}
    </section>
  );
}
