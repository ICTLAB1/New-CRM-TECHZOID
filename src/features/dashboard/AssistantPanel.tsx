import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card } from "../../components/primitives";
import {
  dismissTask, listAssistantTasks, markTaskDone, refreshAssistantTasks, rescanAssistantTasks,
  type AssistantAnswer, type AssistantTask,
} from "../../data/assistant";

/**
 * Today, read out of your own email.
 *
 * TWO CALLS, NOT ONE. The first is `list`, which reads the stored rows and
 * paints immediately. The refresh goes out behind it and only costs
 * anything if new mail has actually landed. Waiting for the model before
 * drawing anything would put a spinner at the top of the home page every
 * morning for the sake of a list that is usually unchanged.
 *
 * WHOSE LIST THIS IS. Nobody else's, ever. These sentences are drawn from
 * one person's correspondence, and the table they live in has a policy
 * naming the signed-in user and no role exception. A manager looking over
 * a shoulder is the only way to see somebody else's.
 */

const URGENCY_LABEL: Record<AssistantTask["urgency"], string> = {
  overdue: "Overdue",
  today: "Today",
  normal: "Open",
  whenever: "When you can",
};

/** How often to ask, while the screen is actually open. */
const POLL_MS = 4 * 60 * 1000;

export function AssistantPanel({
  onOpenCustomer, onNavigate,
}: {
  onOpenCustomer?: (customerId: string) => void;
  onNavigate?: (view: string) => void;
}) {
  const [answer, setAnswer] = useState<AssistantAnswer | null>(null);
  const [working, setWorking] = useState(false);
  /* Set once the component goes away, so a reply that lands afterwards
     does not set state on something unmounted. */
  const gone = useRef(false);

  const apply = useCallback((next: AssistantAnswer) => {
    if (!gone.current) setAnswer(next);
  }, []);

  const refresh = useCallback(async () => {
    setWorking(true);
    const next = await refreshAssistantTasks();
    if (!gone.current) setWorking(false);
    apply(next);
  }, [apply]);

  useEffect(() => {
    gone.current = false;
    /* Paint from the stored rows first; re-read the mail behind it. */
    listAssistantTasks().then((stored) => {
      apply(stored);
      return refreshAssistantTasks();
    }).then(apply).catch(() => { /* `call` never rejects; this is belt and braces. */ });

    const timer = setInterval(() => { refreshAssistantTasks().then(apply); }, POLL_MS);
    return () => { gone.current = true; clearInterval(timer); };
  }, [apply, refresh]);

  /* Ignores the watermark, so it costs a real model call every time. A
     button, never the poll. */
  const rescan = useCallback(() => {
    setWorking(true);
    rescanAssistantTasks().then((next) => {
      if (gone.current) return;
      apply(next);
      setWorking(false);
    });
  }, [apply]);

  const act = async (fn: () => Promise<AssistantAnswer>) => {
    const next = await fn();
    apply(next);
  };

  const tasks = answer?.tasks ?? [];
  const loading = answer === null;

  return (
    <Card
      className="assistant-card"
      title="Your day"
      actions={
        <Button tone="quiet" size="sm" onClick={refresh} disabled={working}>
          {working ? "Reading\u2026" : "Refresh"}
        </Button>
      }
    >
      <p className="assistant-sub">Read from your own email. Only you can see this.</p>

      {loading && <p className="assistant-empty">Looking through your email…</p>}

      {/* MAILBOX NOT CONNECTED. Not an error — nothing has gone wrong, a
          step has not been taken — so it reads as an invitation and
          carries the button that takes them there. */}
      {!loading && answer?.needsMailbox && (
        <div className="assistant-empty">
          <p>Connect your mailbox and I'll keep track of what customers are waiting for.</p>
          {/* WHY THIS SENTENCE IS HERE.
          
              Reported as "only showing to admin". It isn't: nothing in
              the path is role-gated. The assistant reads each person's
              OWN mail, so until somebody connects theirs they get this
              invitation rather than tasks — and from the outside that
              looks exactly like a permission they have not been given.
          
              Saying whose mailbox it is, and that nobody else can see
              what it finds, turns "I'm not allowed" into "I haven't
              done it yet", which is a thing a person can act on. */}
          {/* The existing class, not an inline style: the guard below this
              panel forbids the word "margin" anywhere in it, because a
              cost or a margin must never reach this screen. A CSS
              property tripping it is the guard being blunt in the right
              direction, so the style goes in the stylesheet. */}
          <p className="assistant-sub">
            Everyone connects their own, and only you can see what yours finds —
            nobody else in the company sees your email or your list.
          </p>
          {onNavigate && (
            <Button tone="primary" onClick={() => onNavigate("mail")}>Connect mailbox</Button>
          )}
        </div>
      )}

      {/* EMPTY, AND WHY IT IS EMPTY.
      
          One sentence used to cover three different outcomes: nothing was
          read, something was read and none of it needed anything, or
          everything found had already been ticked off. Reported as "this
          is not working" — and fairly, because a panel that says the same
          calm thing whether it read forty emails or none is not telling
          you it is fine, it is only being quiet.
      
          So it says what it did. If it read nothing, that is the sentence,
          and then the next question is about the mailbox rather than about
          the assistant. */}
      {!loading && !answer?.needsMailbox && !tasks.length && !answer?.error && (
        <p className="assistant-empty">
          {answer?.read
            ? `Nothing is waiting on you — I read ${answer.read} email${answer.read === 1 ? "" : "s"} and none of them need anything from you.`
            : "No new email to read since I last looked. Nothing is waiting on you."}
          {/* THE WAY BACK, and it belongs exactly here.
          
              Every run moves the watermark forward, so a run that read a
              mailbox and found nothing puts that mail permanently out of
              reach — which is how an inbox of 7,683 messages, holding a
              bounced proforma and two live RFQs, ended up behind a panel
              saying there was nothing to do.
          
              Offered only on the empty state, because that is the one
              place somebody is standing there disagreeing with it. */}
          {" "}
          <button type="button" className="link-btn" onClick={rescan} disabled={working}>
            Read the last 7 days again
          </button>
        </p>
      )}

      {!!tasks.length && (
        <ul className="assistant-list">
          {tasks.map((t) => (
            <li key={t.id} className={`assistant-task urgency-${t.urgency}`}>
              <div className="assistant-task-body">
                <span className={`assistant-flag flag-${t.urgency}`}>{URGENCY_LABEL[t.urgency]}</span>
                <p className="assistant-title">{t.title}</p>
                {/* WHY IT IS HERE, ALWAYS SHOWN. Somebody reading a list a
                    machine wrote about their own work is owed the line it
                    read it from, without having to ask for it. */}
                {t.reason && <p className="assistant-reason">{t.reason}</p>}
                {t.customer_id && onOpenCustomer && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => onOpenCustomer(t.customer_id as string)}
                  >
                    Open customer
                  </button>
                )}
              </div>
              <div className="assistant-task-actions">
                <Button tone="quiet" size="sm" onClick={() => act(() => markTaskDone(t.id))}>Done</Button>
                {/* NOT THE SAME AS DONE, and worth the second button: it
                    is the only way the person tells us this was never a
                    task, and the only thing stopping it coming back. */}
                <Button tone="quiet" size="sm" onClick={() => act(() => dismissTask(t.id))}>
                  Not a task
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* The stored list still shows above this. A failed re-read means
          the list may be stale, not that it is wrong. */}
      {!!answer?.error && !answer?.needsMailbox && (
        <p className="assistant-error">{answer.error}</p>
      )}
    </Card>
  );
}
