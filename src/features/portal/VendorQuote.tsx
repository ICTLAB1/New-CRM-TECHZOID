import { useEffect, useMemo, useState } from "react";
import { Button, Chip, Field, Input, Textarea } from "../../components/primitives";
import { readQuotingToken } from "../../domain/portal/token";
import { fnPath } from "../../data/functions";
import { lineLabel } from "../../domain/purchasing/requisitionNotice";
import { fmtDate } from "../../domain/dates";

/**
 * The page a supplier puts their prices on.
 *
 * ── WHO IS LOOKING AT THIS ───────────────────────────────────────────
 *
 * A distributor's sales desk, on a phone, between two other enquiries.
 * They have no account here and never will; what they have is a link
 * from an email or a WhatsApp. Everything below follows from that:
 *
 *   · ONE PAGE, NO SIGN-IN, NO WIZARD. Prices, a lead time, send.
 *   · A LINE THEY CANNOT SUPPLY IS A REAL ANSWER. "No stock on the 840"
 *     is worth as much to the buyer as a price, and a form that forces a
 *     number into every box gets a made-up number.
 *   · WHAT THEY SAID BEFORE COMES BACK. A revised price starts from
 *     their own last answer, not from a blank form.
 *   · NOTHING ABOUT ANYBODY ELSE. Not who else was asked, not what
 *     anybody else quoted, not the customer this is being bought for.
 *     The server decides that — see netlify/functions/rfq-quote.mjs —
 *     and this page never asks for more than it is given.
 *
 * ── WHAT IT NEVER SAYS ───────────────────────────────────────────────
 *
 * "Order", "confirmed", "PO". The buyer has promised nothing by asking,
 * and a supplier who ships against this page has been misled by us.
 */

interface Line {
  id: string;
  desc: string;
  sku?: string;
  brand?: string;
  qty: number;
  unit?: string;
  notes?: string;
}

interface Loaded {
  ok?: boolean;
  open?: boolean;
  late?: boolean;
  vendorName?: string;
  requisition?: {
    number?: string;
    closesAt?: string;
    notes?: string;
    deliverTo?: string;
    currency?: string;
    lines?: Line[];
  };
  quote?: Record<string, unknown> | null;
}

interface Answer {
  price: string;
  gst: string;
  leadDays: string;
  warranty: string;
  remarks: string;
  unable: boolean;
}

const blank = (): Answer => ({ price: "", gst: "18", leadDays: "", warranty: "", remarks: "", unable: false });

const asText = (v: unknown): string =>
  v === null || v === undefined || v === "" ? "" : String(v);

export function VendorQuote() {
  const token = readQuotingToken(window.location);
  const [state, setState] = useState<"loading" | "ready" | "bad" | "sent">("loading");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [currency, setCurrency] = useState("INR");
  const [freight, setFreight] = useState("");
  const [duty, setDuty] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [contactName, setContactName] = useState("");
  const [notes, setNotes] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!token) { setState("bad"); return; }
    let live = true;
    (async () => {
      try {
        const resp = await fetch(`${fnPath("rfq-quote")}?token=${encodeURIComponent(token)}`);
        const body = (await resp.json()) as Loaded;
        if (!live) return;
        if (!resp.ok || !body?.ok) { setState("bad"); return; }
        setLoaded(body);

        const lines = body.requisition?.lines ?? [];
        /* THEIR OWN LAST ANSWER, where there is one. */
        const previous = (body.quote?.["lines"] as Record<string, unknown>[] | undefined) ?? [];
        const byLine = new Map(previous.map((l) => [String(l["lineId"] ?? ""), l]));
        setAnswers(Object.fromEntries(lines.map((l) => {
          const was = byLine.get(l.id);
          return [l.id, was
            ? {
              price: asText(was["price"]),
              gst: asText(was["gst"]) || "18",
              leadDays: asText(was["leadDays"]),
              warranty: asText(was["warranty"]),
              remarks: asText(was["remarks"]),
              unable: !!was["unable"],
            }
            : blank()];
        })));
        setCurrency(asText(body.quote?.["currency"]) || body.requisition?.currency || "INR");
        setFreight(asText(body.quote?.["freight"]));
        setDuty(asText(body.quote?.["duty"]));
        setPaymentTerms(asText(body.quote?.["paymentTerms"]));
        setValidUntil(asText(body.quote?.["validUntil"]));
        setContactName(asText(body.quote?.["contactName"]));
        setNotes(asText(body.quote?.["notes"]));
        setRevision(Number(body.quote?.["revision"] ?? 0));
        setState("ready");
      } catch {
        if (live) setState("bad");
      }
    })();
    return () => { live = false; };
  }, [token]);

  const lines = loaded?.requisition?.lines ?? [];
  const set = (id: string, patch: Partial<Answer>) =>
    setAnswers((cur) => ({ ...cur, [id]: { ...(cur[id] ?? blank()), ...patch } }));

  /* SOMETHING TO SEND: one price, or one line honestly marked as one
     they cannot supply. Checked here so the button can say why, and
     again on the server because a button is not a rule. */
  const answered = useMemo(
    () => lines.some((l) => {
      const a = answers[l.id];
      return !!a && (a.unable || Number(a.price) > 0);
    }),
    [lines, answers],
  );

  const send = async () => {
    setSending(true);
    setError("");
    try {
      const resp = await fetch(fnPath("rfq-quote"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          currency, freight, duty, paymentTerms, validUntil, contactName, notes,
          lines: lines.map((l) => ({ lineId: l.id, ...(answers[l.id] ?? blank()) })),
        }),
      });
      const body = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !body.ok) {
        setError(body.error || "That did not send. Please try again.");
        return;
      }
      setState("sent");
    } catch {
      setError("That did not send — check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  if (state === "loading") return <Shell><p className="muted">One moment…</p></Shell>;

  if (state === "bad") {
    return (
      <Shell>
        <h1>This link isn't working</h1>
        <p>
          It may have expired, or been withdrawn, or the email may have broken it across two
          lines. Please reply to the message it came in and ask for a fresh one — nothing you
          have done is wrong.
        </p>
      </Shell>
    );
  }

  if (state === "sent") {
    return (
      <Shell>
        <h1>Thank you — we have your prices</h1>
        <p>
          They have gone straight to the buyer. If anything changes, open this link again and
          send a revised price; we keep both and compare the latest.
        </p>
        <p className="muted">
          This was a request for prices only. Nothing has been ordered.
        </p>
      </Shell>
    );
  }

  const req = loaded?.requisition;

  return (
    <Shell wide>
      <h1>Your best price, please</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        {loaded?.vendorName ? <>For {loaded.vendorName}. </> : null}
        {req?.number ? <>Our reference {req.number}. </> : null}
        {req?.closesAt ? <>We would like an answer by {fmtDate(req.closesAt)}.</> : null}
      </p>

      {/* LATE IS TAKEN, AND SAID SO. A supplier who answers the morning
          after is still telling us something true, and a page that
          refused them would lose the buyer a price. */}
      {loaded?.late ? (
        <p className="field-msg">
          This was due back on {fmtDate(req?.closesAt)}. You can still send it — we will mark it
          as a late answer, and the buyer decides.
        </p>
      ) : null}

      {revision > 0 ? (
        <p className="field-hint">
          You answered this before. Your last prices are filled in — change what you need and
          send again. We keep both.
        </p>
      ) : null}

      {req?.notes ? <p><strong>{req.notes}</strong></p> : null}
      {req?.deliverTo ? <p className="muted">Delivery to {req.deliverTo}.</p> : null}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>What we need</th>
              <th className="num">Unit price</th>
              <th className="num">GST %</th>
              <th className="num">Days</th>
              <th>Warranty</th>
              <th>Remarks</th>
              <th>Can't supply</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const a = answers[l.id] ?? blank();
              return (
                <tr key={l.id} className={a.unable ? "muted" : undefined}>
                  <td data-head className="strong">
                    {lineLabel(l)}
                    {l.notes ? <div className="muted doc-paid">{l.notes}</div> : null}
                  </td>
                  <td data-label="Unit price" className="num">
                    <Input
                      inputMode="decimal"
                      aria-label={`Unit price for ${l.desc}`}
                      style={{ maxWidth: 120, textAlign: "right" }}
                      value={a.price}
                      disabled={a.unable}
                      onChange={(e) => set(l.id, { price: e.target.value })}
                    />
                  </td>
                  <td data-label="GST %" className="num">
                    <Input
                      inputMode="decimal"
                      aria-label={`GST percent for ${l.desc}`}
                      style={{ maxWidth: 80, textAlign: "right" }}
                      value={a.gst}
                      disabled={a.unable}
                      onChange={(e) => set(l.id, { gst: e.target.value })}
                    />
                  </td>
                  <td data-label="Days" className="num">
                    <Input
                      inputMode="numeric"
                      aria-label={`Delivery days for ${l.desc}`}
                      style={{ maxWidth: 80, textAlign: "right" }}
                      value={a.leadDays}
                      disabled={a.unable}
                      onChange={(e) => set(l.id, { leadDays: e.target.value })}
                    />
                  </td>
                  <td data-label="Warranty">
                    <Input
                      aria-label={`Warranty for ${l.desc}`}
                      style={{ maxWidth: 140 }}
                      value={a.warranty}
                      disabled={a.unable}
                      onChange={(e) => set(l.id, { warranty: e.target.value })}
                    />
                  </td>
                  <td data-label="Remarks">
                    <Input
                      aria-label={`Remarks for ${l.desc}`}
                      value={a.remarks}
                      onChange={(e) => set(l.id, { remarks: e.target.value })}
                      placeholder="price for 50+, ships from Singapore…"
                    />
                  </td>
                  {/* A REAL ANSWER, not a gap. "No stock on the 840" is
                      worth as much to the buyer as a price is. */}
                  <td data-label="Can't supply">
                    <input
                      type="checkbox"
                      aria-label={`Cannot supply ${l.desc}`}
                      checked={a.unable}
                      onChange={(e) => set(l.id, { unable: e.target.checked })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <Field label="Prices are in">
          <Input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </Field>
        <Field label="Payment terms" hint="30 days, advance, against delivery…">
          <Input value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} />
        </Field>
        {/* ASKED SEPARATELY BECAUSE IT IS CHARGED SEPARATELY. Freight
            folded into a unit price makes one supplier look dearer than
            another who left it off. */}
        <Field label="Freight for the whole order" hint="Leave blank if it is included.">
          <Input inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} />
        </Field>
        <Field label="Duty and clearing" hint="For anything imported. Blank if none.">
          <Input inputMode="decimal" value={duty} onChange={(e) => setDuty(e.target.value)} />
        </Field>
        <Field label="These prices hold until">
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
        <Field label="Your name">
          <Input value={contactName} onChange={(e) => setContactName(e.target.value)} />
        </Field>
      </div>

      <Field label="Anything else we should know">
        <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {error ? <p className="field-msg">{error}</p> : null}

      <div className="row-tight" style={{ marginTop: 14, alignItems: "center" }}>
        <Button
          tone="primary"
          loading={sending}
          disabled={!answered}
          title={answered ? undefined : "Put a price on at least one line, or tick what you cannot supply."}
          onClick={() => void send()}
        >
          {revision > 0 ? "Send revised prices" : "Send my prices"}
        </Button>
        <Chip tone="neutral" dot={false}>Request for prices — not an order</Chip>
      </div>
    </Shell>
  );
}

function Shell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="onboarding-page">
      <div className={`onboarding-card${wide ? " is-wide" : ""}`}>{children}</div>
    </div>
  );
}
