import { useEffect, useMemo, useState } from "react";
import { Check, Clock, Lock, ShieldCheck } from "lucide-react";
import { Button, Card, Chip, Field, Input, Select, Textarea } from "../../components/primitives";
import { displayName } from "../../domain/leads/repName";
import { STATE_NAMES } from "../../domain/geo/states";
import { SEGMENTS } from "../../domain/pipeline/stages";
import { COUNTRIES } from "../../domain/geo/countries";
import { gstinMessage, validateGSTIN } from "../../domain/gstin/validate";
import { taxIdLabel, taxIdProblem } from "../../domain/geo/taxId";
import { currencyForCountry } from "../../domain/geo/currencyForCountry";
import { CURRENCIES } from "../../domain/currency/currencies";
import { fnPath } from "../../data/functions";
import { lookupGstin } from "../../data/verification";
import { fieldsFromGstin, type FillResult } from "../../domain/verification/autofill";

/**
 * The public registration form.
 *
 * Reached at `?lead=<salesperson-id>`, a link any CRM user can share. No
 * sign-in: a customer fills in their own details and they land as a lead in
 * the referring salesperson's pipeline.
 *
 * Everything on this page is written for somebody who has never seen the CRM
 * and is doing us a favour by filling it in. It asks for as little as it can,
 * explains why it wants a GSTIN, and never blames them for a link that a
 * salesperson typed wrongly.
 */

interface Branding {
  valid: boolean;
  repName?: string;
  company?: { name?: string; logo?: string | null; tagline?: string; website?: string };
  accentColor?: string;
  /** Whatever this workspace has added to its own customer record. Asked
   *  here so a lead arrives complete rather than needing a phone call to
   *  fill in the fields somebody thought were worth adding. */
  customFields?: { id: string; label: string }[];
}

type Status = "loading" | "invalid" | "ready" | "sending" | "sent";

const BLANK = {
  company: "", contact: "", designation: "", email: "", phone: "",
  country: "India", state: "Delhi", city: "", address: "", pincode: "",
  gstin: "", pan: "", taxId: "", segment: "", message: "",
  altPhone: "", companyWebsite: "", whatsappOptIn: "",
  shipAddress: "", shipCity: "", shipState: "", shipPincode: "",
  shipContact: "", shipPhone: "",
  /* The honeypot. Never shown to a person; a value here means a bot. */
  website: "",
};

/** "UAE Dirham (AED)" — the name as well as the code, because somebody
 *  reading a form they have never seen before should not have to know what
 *  three letters mean. */
function currencyLabel(code: string): string {
  const row = CURRENCIES.find((c) => c[0] === code);
  return row ? `${row[2]} (${code})` : code;
}

export function PublicLeadForm({ refId }: { refId: string }) {
  const [status, setStatus] = useState<Status>("loading");
  const [branding, setBranding] = useState<Branding | null>(null);
  const [form, setForm] = useState({ ...BLANK });
  const [extra, setExtra] = useState<Record<string, string>>({});
  /* Off by default: most customers take delivery where they are billed, and
     a form that opens with two addresses on it is a form fewer people
     finish. */
  const [shipElsewhere, setShipElsewhere] = useState(false);
  const [error, setError] = useState("");
  const [account, setAccount] = useState<{ url: string; days: number }>({ url: "", days: 0 });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(fnPath("public-lead-info") + "?ref=" + encodeURIComponent(refId))
      .then((r) => r.json())
      .then((data: Branding) => {
        if (!live) return;
        if (!data.valid) { setStatus("invalid"); return; }
        setBranding(data);
        setStatus("ready");
      })
      .catch(() => { if (live) setStatus("invalid"); });
    return () => { live = false; };
  }, [refId]);

  const set = (key: keyof typeof BLANK) => (e: { target: { value: string } }) =>
    setForm((cur) => ({ ...cur, [key]: e.target.value }));

  const isIndia = form.country === "India";
  /* ── looking the GSTIN up ──────────────────────────────────────────
     Filling this form is the worst part of becoming a customer: a dozen
     fields the person has to copy off a certificate, on a phone, to a
     company they have not bought from yet. The register already holds
     most of them.

     IT FIRES WHEN THE NUMBER IS COMPLETE AND WELL FORMED, not on every
     keystroke — the checksum passing is the signal that they have
     finished typing, and it costs nothing to test. A malformed number
     is never sent: the register would only confirm what fifteen
     characters of arithmetic already said.

     Nothing is overwritten. fieldsFromGstin() fills blanks and reports
     anything that disagrees, so a person who has already typed their
     address keeps it. */
  const [lookup, setLookup] = useState<{
    busy: boolean; gstin: string; result: FillResult | null; error: string;
  }>({ busy: false, gstin: "", result: null, error: "" });

  const lookUp = async (gstin: string) => {
    if (lookup.busy || lookup.gstin === gstin) return;
    setLookup({ busy: true, gstin, result: null, error: "" });

    const out = await lookupGstin(gstin, { ref: refId });
    if (out.state !== "ok") {
      /* A registration the register does not know is worth saying;
         anything else is our problem, not theirs, and must not stop
         them finishing the form. */
      setLookup({
        busy: false, gstin, result: null,
        error: out.state === "not-found" ? out.message : "",
      });
      return;
    }

    /* Worked out BEFORE the update, not inside it. A state updater has to
       be pure — React runs it twice in development to prove it — and one
       that also assigns to a variable outside itself gives a different
       answer the second time. */
    const filled = fieldsFromGstin(out.result.registration, {
      company: form.company, state: form.state, city: form.city,
      address: form.address, pincode: form.pincode, pan: form.pan,
    });
    setForm((cur) => ({ ...cur, ...filled.fills }));
    setLookup({ busy: false, gstin, result: filled, error: "" });
  };

  /* What this customer's country calls the number, used for the field's
     label, its hint and its complaint alike — so all three agree. */
  const taxLabel = taxIdLabel(form.country);
  const taxIdBad = taxIdProblem(form.taxId, form.country) !== "";

  const gstinCheck = validateGSTIN(form.gstin);
  const gstinBad = form.gstin.trim().length > 0 && !gstinCheck.valid;

  /* WHAT IS STILL STOPPING THE SEND, in the customer's own words and in
     the order the form asks for it, so the first thing named is the
     first thing they will find scrolling back up. Empty means nothing
     is. The button reads this instead of repeating the same list of
     conditions in a second place that could drift from this one. */
  const blocking = useMemo(() => {
    const missing: string[] = [];
    if (!form.company.trim()) missing.push("your company name");
    if (!form.contact.trim()) missing.push("your name");
    if (!form.email.trim()) missing.push("an email address");
    if (!form.phone.trim()) missing.push("a phone number");
    if (!form.address.trim()) missing.push("your billing address");
    if (!form.city.trim()) missing.push("your city");
    if (!form.pincode.trim()) missing.push(isIndia ? "your PIN code" : "your post code");
    if (shipElsewhere && !form.shipAddress.trim()) missing.push("the delivery address");

    if (missing.length) {
      const last = missing[missing.length - 1] as string;
      const list = missing.length === 1 ? last : `${missing.slice(0, -1).join(", ")} and ${last}`;
      return `Still needed: ${list}.`;
    }
    /* A number that is wrong is a different problem from one that is
       missing, and says so rather than joining the list above.
       taxIdBad belongs here beside gstinBad: without it a customer
       abroad could send a malformed TRN and meet a server refusal
       instead of the message already under the field. */
    if (gstinBad) return "That GSTIN doesn't look right yet — check it above.";
    if (taxIdBad) return `That ${taxLabel} doesn't look right yet — check it above.`;
    return "";
  }, [form, shipElsewhere, gstinBad, taxIdBad, taxLabel, isIndia]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setStatus("sending");
    try {
      const resp = await fetch(fnPath("submit-lead"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refId, ...form, customFields: extra,
          /* The tick is what decides it, not whether the boxes happen to
             have something in them — somebody who types an address and then
             changes their mind must not have it used anyway. */
          shipSame: !shipElsewhere,
          ...(shipElsewhere ? {} : {
            shipAddress: "", shipCity: "", shipState: "", shipPincode: "",
            shipContact: "", shipPhone: "",
          }),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.error) {
        setError(typeof data.error === "string" ? data.error : "Something went wrong. Please try again.");
        setStatus("ready");
        return;
      }
      /* The account the registration just opened, when one could be
         opened. Empty is normal and not an error — the server says so
         rather than failing a registration over a link. */
      setAccount({
        url: typeof data.accountUrl === "string" ? data.accountUrl : "",
        days: typeof data.accountDays === "number" ? data.accountDays : 0,
      });
      setStatus("sent");
    } catch {
      setError("Couldn't reach us just now — check your connection and try again.");
      setStatus("ready");
    }
  };

  const rep = displayName(branding?.repName);
  const brandMark = (
    <header className="lead-brand">
      {branding?.company?.logo
        ? <img src={branding.company.logo} alt="" className="public-logo" />
        : null}
      <div>
        <div className="public-company">{branding?.company?.name || "Registration"}</div>
        {branding?.company?.tagline ? <div className="lead-tagline">{branding.company.tagline}</div> : null}
      </div>
    </header>
  );

  if (status === "loading") return <Centred>Loading…</Centred>;

  if (status === "invalid") {
    return (
      <Centred>
        <Card title="This link isn't valid">
          <p style={{ margin: 0 }}>
            Please check the link, or ask whoever sent it to you for a fresh one. Nothing you type here would
            reach them until it works.
          </p>
        </Card>
      </Centred>
    );
  }

  if (status === "sent") {
    return (
      <main className="public-form">
        <div className="public-panel lead-page">
          {brandMark}
          {/* THE LAST THING THEY SEE OF US. It says what happens next and
              who it happens from — the two things somebody who has just
              handed over their details actually wants to know. */}
          <section className="lead-done">
            <div className="lead-done-tick" aria-hidden="true"><Check size={22} /></div>
            <h1>Thank you — we have your details</h1>
            <p>
              {rep ? `${rep} will prepare your quotation and be in touch shortly.`
                   : "Your quotation will be prepared and somebody will be in touch shortly."}
            </p>
            {account.url ? (
              /* THE ACCOUNT, HANDED OVER WHILE THEY ARE STILL HERE. A
                 registration that ends at "thank you" leaves somebody
                 who has just typed out their company and their tax
                 number with nothing to look at. This is the one moment
                 they are certain to be reading. */
              <div className="lead-account">
                <div className="lead-account-head">
                  <span className="lead-account-badge" aria-hidden="true"><Check size={15} /></span>
                  <div>
                    <strong>Your account is open</strong>
                    <p className="muted">
                      Quotations, invoices, subscriptions and support tickets, all in one place. No
                      password — this link is the key, so keep it to people who should see your account.
                    </p>
                  </div>
                </div>
                <div className="lead-account-link">
                  <input className="mono" readOnly value={account.url} onFocus={(e) => e.currentTarget.select()} />
                  <Button
                    tone="default"
                    onClick={() => {
                      void navigator.clipboard?.writeText(account.url);
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 2000);
                    }}
                  >
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </div>
                <div className="lead-account-go">
                  <a className="btn btn-primary" href={account.url}>Open my account</a>
                  {account.days > 0 ? (
                    <span className="muted">
                      {/* Said plainly rather than discovered later. */}
                      Good for {account.days} days — ask us for a fresh link any time.
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}
            <p className="lead-done-note">
              {/* NOT "we have emailed you this link" — the registration
                  sends no email, and a page that says otherwise sends
                  somebody to watch an inbox that will stay empty. Your
                  quotation does arrive by email; the account link is on
                  this screen and nowhere else, which is exactly why it
                  says to keep it. */}
              {account.url
                ? "Your quotation goes to the email address you gave us. Keep this link somewhere safe — it is the only copy you have been given."
                : "It goes to the email address you gave us. There is nothing else for you to do, and you can close this page."}
            </p>
          </section>
          {branding?.company?.name || branding?.company?.website ? (
            <footer className="public-foot muted">
              {[branding?.company?.name, branding?.company?.website].filter(Boolean).join(" · ")}
            </footer>
          ) : null}
        </div>
      </main>
    );
  }

  const company = branding?.company;
  const sending = status === "sending";

  return (
    <main className="public-form">
      <div className="public-panel lead-page">
        {brandMark}

        {/* WHY ANYBODY SHOULD FILL THIS IN, before the first box. The page
            used to open straight onto fifteen fields under the heading
            "Your details", which asks for a lot and offers nothing — and
            it is the first thing a new customer ever sees of this
            company. */}
        <section className="lead-hero">
          <h1>Let us get your quotation right first time</h1>
          <p className="lead-hero-line">
            {rep
              ? `${rep} needs a few details to price this properly and to make out the paperwork in your company's name.`
              : "We need a few details to price this properly and to make out the paperwork in your company's name."}
          </p>
          {/* Every one of these is a fact about this form, not a claim
              about the company. Nothing here is invented.

              THE SECOND ONE USED TO READ "No account, nothing to sign
              in to". It became untrue the moment sending this form
              started opening an account, and a promise broken on the
              very next screen is worse than one never made. What is
              still true, and is the part anybody actually cared about,
              is that there is no password — so that is what it says. */}
          <ul className="lead-points">
            <li><Clock size={14} /> About two minutes</li>
            <li><Lock size={14} /> Opens your account — no password to remember</li>
            <li><ShieldCheck size={14} /> Used only to prepare your quotation</li>
          </ul>
        </section>

        <form onSubmit={(e) => void submit(e)} className="lead-form">
          <Section n={1} title="About you" blurb="Who we should write to.">
              <div className="grid grid-2">
                <Field label={<Required>Company or organisation</Required>}>
                  <Input required value={form.company} onChange={set("company")} />
                </Field>
                <Field label={<Required>Your name</Required>}>
                  <Input required value={form.contact} onChange={set("contact")} />
                </Field>
                <Field label="Your role" hint="Optional.">
                  <Input value={form.designation} onChange={set("designation")} />
                </Field>
                <Field label={<Required>Email</Required>} hint="Where the quotation is sent.">
                  <Input type="email" required value={form.email} onChange={set("email")} />
                </Field>
                <Field label={<Required>Phone</Required>}>
                  <Input required value={form.phone} onChange={set("phone")} placeholder="+91 98100 12345" />
                </Field>
                <Field label="Alternate phone" hint="Optional — for when the first one doesn't answer.">
                  <Input value={form.altPhone} onChange={set("altPhone")} />
                </Field>
                <Field label="Website" hint="Optional.">
                  <Input value={form.companyWebsite} onChange={set("companyWebsite")} placeholder="www.example.com" />
                </Field>
                <Field
                  label="Country"
                  /* Shown to the person filling the form, because a country
                     chosen by accident is caught here in a second and on an
                     invoice weeks later. */
                  hint={isIndia
                    ? undefined
                    : `We'll quote you in ${currencyLabel(currencyForCountry(form.country))}, with no Indian GST.`}
                >
                  <Select value={form.country} onChange={set("country")}>
                    {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                </Field>
              </div>
          </Section>

          <Section
            n={2}
            title="Where to bill you"
            blurb="This address is printed on the quotation and the invoice that follows it."
          >
              <div className="grid grid-2">
                <Field label={<Required>Billing address</Required>} hint="As it should appear on your invoice.">
                  <Textarea rows={4} required value={form.address} onChange={set("address")} />
                </Field>
                <div className="stack">
                  <div className="grid grid-2">
                    <Field label={<Required>City</Required>}><Input required value={form.city} onChange={set("city")} /></Field>
                    <Field label={<Required>{isIndia ? "PIN code" : "Post code"}</Required>}>
                      <Input required value={form.pincode} onChange={set("pincode")} />
                    </Field>
                  </div>
                  {isIndia ? (
                    <Field label="State" hint="Decides how tax is charged, so it's worth getting right.">
                      <Select value={form.state} onChange={set("state")}>
                        {STATE_NAMES.map((name) => <option key={name} value={name}>{name}</option>)}
                      </Select>
                    </Field>
                  ) : (
                    <Field label="State or region" hint="Optional.">
                      <Input value={form.state} onChange={set("state")} />
                    </Field>
                  )}
                </div>
              </div>

              <div>
                <label className="row-tight" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={shipElsewhere}
                    onChange={(e) => setShipElsewhere(e.target.checked)}
                  />
                  <span>Deliver somewhere else</span>
                </label>
                <p className="field-hint" style={{ margin: "4px 0 0 24px" }}>
                  Tick this if the goods should go to a different site from the billing address.
                </p>
              </div>

              {shipElsewhere ? (
                <div className="stack">
                  <Field label="Delivery address">
                    <Textarea rows={2} value={form.shipAddress} onChange={set("shipAddress")} />
                  </Field>
                  <div className="grid grid-2">
                    <Field label="City"><Input value={form.shipCity} onChange={set("shipCity")} /></Field>
                    <Field label={isIndia ? "PIN code" : "Post code"}>
                      <Input value={form.shipPincode} onChange={set("shipPincode")} />
                    </Field>
                    {isIndia ? (
                      <Field label="State">
                        <Select value={form.shipState} onChange={set("shipState")}>
                          <option value="">Same as billing</option>
                          {STATE_NAMES.map((name) => <option key={name} value={name}>{name}</option>)}
                        </Select>
                      </Field>
                    ) : (
                      <Field label="State or region" hint="Optional.">
                        <Input value={form.shipState} onChange={set("shipState")} />
                      </Field>
                    )}
                    <Field label="Who receives it" hint="Optional — a name for the delivery note.">
                      <Input value={form.shipContact} onChange={set("shipContact")} />
                    </Field>
                    <Field label="Phone at the site" hint="Optional.">
                      <Input value={form.shipPhone} onChange={set("shipPhone")} />
                    </Field>
                  </div>
                </div>
              ) : null}
          </Section>

          {isIndia ? (
            <Section
              n={3}
              title="Tax details"
              blurb="Both optional — but a GSTIN on the invoice is what lets you claim the input credit."
            >
                <div className="grid grid-2">
                  <Field
                    label="GSTIN"
                    hint="15 characters, as printed on your registration certificate."
                    error={gstinBad ? gstinMessage(gstinCheck) : undefined}
                  >
                    <Input
                      className="mono"
                      value={form.gstin}
                      invalid={gstinBad}
                      onChange={(e) => {
                        const next = e.target.value.toUpperCase();
                        setForm((cur) => ({ ...cur, gstin: next }));
                        const check = validateGSTIN(next);
                        if (check.valid) void lookUp(check.clean);
                      }}
                    />
                    {lookup.busy ? (
                      <p className="muted" style={{ marginTop: 6 }}>Looking this up on the GST register…</p>
                    ) : lookup.result ? (
                      <div style={{ marginTop: 6 }}>
                        <Chip tone={lookup.result.status.tone}>{lookup.result.status.text}</Chip>
                        {Object.keys(lookup.result.fills).length ? (
                          <p className="muted" style={{ marginTop: 6 }}>
                            Filled in from your registration &mdash; please check it and correct anything that
                            is out of date.
                          </p>
                        ) : null}
                        {lookup.result.kept.length ? (
                          <p className="muted" style={{ marginTop: 6 }}>
                            Left as you typed it: {lookup.result.kept.map((k) => k.field).join(", ")}. The
                            register has something different, which is fine if you have moved.
                          </p>
                        ) : null}
                      </div>
                    ) : lookup.error ? (
                      <p className="muted" style={{ marginTop: 6 }}>{lookup.error}</p>
                    ) : null}
                  </Field>
                  <Field label="PAN" hint="Optional.">
                    <Input
                      className="mono"
                      value={form.pan}
                      onChange={(e) => setForm((cur) => ({ ...cur, pan: e.target.value.toUpperCase() }))}
                    />
                  </Field>
                </div>
            </Section>
          ) : (
            /* OUTSIDE INDIA THE FORM USED TO ASK NOTHING AT ALL. The whole
               tax section was hidden, so a customer in Dubai or London had
               nowhere to give their number and the invoice went out without
               one — which their accounts department then has to chase.

               Asked in their own country's word, and never validated like a
               GSTIN: a TRN and a VAT number have formats that differ by
               country and change by statute, so a rule invented here would
               refuse a real customer's real number. */
            <Section
              n={3}
              title="Tax details"
              blurb={`Optional — but your ${taxLabel} on the invoice is what lets your accounts team claim it back.`}
            >
                <div className="grid grid-2">
                  <Field
                    label={taxLabel}
                    hint={`As printed on your ${form.country} tax registration certificate.`}
                    error={taxIdBad ? taxIdProblem(form.taxId, form.country) : undefined}
                  >
                    <Input
                      className="mono"
                      value={form.taxId}
                      invalid={taxIdBad}
                      onChange={set("taxId")}
                    />
                  </Field>
                </div>
            </Section>
          )}

          <Section
            n={4}
            title="What you need"
            blurb="All optional — anything here saves a phone call later."
          >
              {/* Asked, not assumed. WhatsApp's own rules require consent
                  before a business sends the first message, and a tick
                  somebody chose is the only thing that counts as one. */}
              <label className="row-tight" style={{ cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={form.whatsappOptIn === "yes"}
                  onChange={(e) => setForm((cur) => ({ ...cur, whatsappOptIn: e.target.checked ? "yes" : "" }))}
                />
                <span>You can send me updates about this enquiry on WhatsApp</span>
              </label>

              <Field label="Type of organisation" hint="Optional — it helps us quote the right way.">
                <Select value={form.segment} onChange={set("segment")}>
                  <option value="">Select…</option>
                  {SEGMENTS.map((seg) => <option key={seg} value={seg}>{seg}</option>)}
                </Select>
              </Field>

              {/* Whatever this workspace decided its customer record needs.
                  Asked here rather than chased on the phone afterwards. */}
              {branding?.customFields?.length ? (
                <div className="grid grid-2">
                  {branding.customFields.map((cf) => (
                    <Field key={cf.id} label={cf.label} hint="Optional.">
                      <Input
                        value={extra[cf.id] ?? ""}
                        onChange={(e) => setExtra((cur) => ({ ...cur, [cf.id]: e.target.value }))}
                      />
                    </Field>
                  ))}
                </div>
              ) : null}

              <Field label="Anything we should know" hint="Optional — what you're looking for, quantities, timing.">
                <Textarea rows={3} value={form.message} onChange={set("message")} />
              </Field>
          </Section>

          {/* Hidden from people, irresistible to bots. Deliberately not
              display:none — some bots skip those. */}
          <div className="honeypot" aria-hidden="true">
            <label htmlFor="lead-website">Leave this empty</label>
            <input id="lead-website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} />
          </div>

          {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}

          {/* THE SEND, ON ITS OWN. It was the last line of a long card,
              which on a phone meant scrolling past fifteen fields to find
              out whether there was anything left to do. */}
          <div className="lead-send">
            <Button type="submit" tone="primary" size="lg" disabled={sending || !!blocking}>
              {sending ? "Sending…" : "Send my details"}
            </Button>
            <p className="lead-send-note">
              {/* A DEAD BUTTON THAT WILL NOT SAY WHY. It was disabled
                  until seven fields were filled and explained none of
                  it, so somebody who missed one — a PIN code, four
                  cards up — saw a greyed-out button and no way to find
                  out what was wrong with it. The fields are marked
                  required, but "required" at the top of a long form and
                  "this is what is stopping you" at the bottom are not
                  the same sentence. */}
              {/* BOTH LINES, NOT ONE INSTEAD OF THE OTHER. They answer
                  different questions — where this goes, and what is
                  stopping it — and an empty form that greets somebody
                  with "Still needed:" everything is scolding them for
                  not having started yet. */}
              {rep
                ? `Goes straight to ${rep}. Used only to prepare your quotation and to get in touch about it.`
                : "Used only to prepare your quotation and to get in touch about it."}
            </p>
            {blocking ? <p className="lead-send-need">{blocking}</p> : null}
          </div>
        </form>

        {/* Only what the company has actually published about itself —
            never a registration, an address or a badge invented here. */}
        {company?.name || company?.website ? (
          <footer className="public-foot muted">
            {[company?.name, company?.website].filter(Boolean).join(" · ")}
          </footer>
        ) : null}
      </div>
    </main>
  );
}

/**
 * One numbered step of the form.
 *
 * FIFTEEN FIELDS UNDER ONE HEADING is a form people abandon; the same
 * fifteen under four numbered headings is four short ones, and at every
 * point you can see which part you are in and how much is left. The number
 * is the whole device — it turns a wall into a sequence.
 */
function Section({ n, title, blurb, children }: {
  n: number;
  title: string;
  blurb?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="lead-step">
      <div className="lead-step-head">
        <span className="lead-step-no" aria-hidden="true">{n}</span>
        <div>
          <h2>{title}</h2>
          {blurb ? <p>{blurb}</p> : null}
        </div>
      </div>
      <div className="stack-wide">{children}</div>
    </section>
  );
}

/**
 * A label on a field that has to be filled in.
 *
 * The Send button is disabled until the required fields are there, and a
 * disabled button with nothing saying why is the most annoying thing a
 * form can do. Marked rather than described, so the eye can find the five
 * fields that matter without reading sixteen labels.
 */
function Required({ children }: { children: React.ReactNode }) {
  return <>{children}<span className="lead-req" title="Required"> *</span></>;
}

function Centred({ children }: { children: React.ReactNode }) {
  return (
    <main className="public-form">
      <div className="public-panel">{children}</div>
    </main>
  );
}
