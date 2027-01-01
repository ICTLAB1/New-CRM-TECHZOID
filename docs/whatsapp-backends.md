# Which WhatsApp back-end is which

**There is now one send path.** Every outbound WhatsApp message the CRM
sends — template or free text, by a button, a daily job or a broadcast —
goes through `netlify/lib/waRelay.mjs` to the WhatsApp Sender relay, so
the admin sees every customer message in the Sender's chat panel.

It used to be four paths under four different environment-variable names,
which was a trap: a key set under one name did nothing for the others,
and the tax invoice bug was exactly this — the key being set was not the
key being read. The old three are still here, switched off behind the
relay, listed below. Only `WA_SENDER_API_KEY` needs to be set now.

**Nothing here has been deleted.** This note says what is live so the
decision to remove anything is a deliberate one, taken by a person.

## The pattern to follow

`netlify/functions/whatsapp-tax-invoice.mjs`, with
`netlify/lib/invoiceWhatsApp.mjs` beside it. It is the only send that
does all four of these, and a new send should copy it:

1. The currency chooses the template, and the template's own rules
   decide the blanks (`lib/whatsappTemplates.mjs` is the one gate: blank
   count, empty values, newlines, missing PDF, currency fit).
2. Every value is read from the record on the server. The browser names
   a record id and nothing else.
3. Every outcome — refused before sending, refused by the relay, or
   accepted — is written to `whatsapp_messages` with the wamid, which is
   the row `applyStatus` in `whatsapp-webhook.mjs` updates when Meta
   reports delivered, read or failed. A send written anywhere else can
   never report back.
4. No failure is silent: the relay's own error text reaches the dialog
   and the invoice.

## Everything goes through one function

`netlify/lib/waRelay.mjs` — `relaySend(body)`, `templateBody({…})`,
`textBody({…})`. It posts to `https://wa.techzoidtechnologies.com/api/v1/send`
with `x-api-key: WA_SENDER_API_KEY`, and it is the only place in the
codebase that does.

**A missing wamid is a failure**, as are a non-200, an `{error}` body and
a timeout. A timeout is not retried: the relay may have sent it, and a
customer who gets the same message twice is worse than one send recorded
as failed.

The callers reach it through two doors, neither of which anyone calls
directly any more:

| Door | What it is |
|---|---|
| `whatsappMeta.sendTemplate` | Every template send. Keeps its old name and signature, so every caller moved at once: `whatsappSender.mjs` and through it the due list, the auto-sends, the payment sender, the reminder runs, the profile broadcast and the notify endpoint. |
| `whatsappMeta.sendText` | Free text inside the 24-hour window. |

### The document header is a link now

The relay's header is `{ link, filename }` and cannot be given a Meta
media id. Only the tax invoice had a public URL; the other four document
templates rendered their PDF in the browser and uploaded the bytes.

So the bytes are parked — `wa_documents`, 48 hours, swept on the way past
— and served at `/api/wa-doc?t=<token>` against an HMAC token that names
one row and expires with it (`lib/waDocLink.mjs`, `lib/waDocStore.mjs`).
It is a weaker thing than a media id and the note in `whatsappMeta.mjs`
says so: what makes it safe is the signature, not the obscurity. Rotating
`JWT_SECRET` revokes every outstanding link.

This needs `CRM_PUBLIC_URL` and `JWT_SECRET` set on the server. Without
either, a document send is refused before anything is written down.

## What still goes straight to Meta

| Path | Why |
|---|---|
| `uploadMedia` / `uploadDocument` | Not used by any template send any more. Kept because nothing else uploads. |
| `markRead` | Not a send. |
| `approvedTemplates` | Reads the template list for the preview. |
| `sendMedia` | **The one customer-facing send still going direct.** The relay's documented free-text shape carries no file. The standing note in `whatsappMeta.mjs` names two ways to close it, both needing an answer from outside the code. |

## The old back-ends, switched off

| Path | Env | Status |
|---|---|---|
| **Meta Graph API** — `lib/whatsappMeta.mjs` | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID` | Still the module every caller imports, but its sends now go through the relay. The variables are still read for the uploads and `markRead` above. |
| **whapi.cloud** — `functions/whatsapp-send.mjs` | `WHATSAPP_API_TOKEN` | **Off.** The endpoint now relays, and logs to `whatsapp_messages` — which it never did before, so a typed message left no record at all. The old body is kept, called by nothing, as `deliverViaWhapiUnused`. |
| **Interakt** — `lib/whatsapp.mjs` | `INTERAKT_API_KEY` | **Off.** It used to fall through to a live Interakt send when `WHATSAPP_TOKEN` was absent — a deployment missing one key would have sent through a different service without saying so. Now unconditional. The old body is kept as `sendViaInteraktUnused`. |

## Unused, kept deliberately

Nothing here has been deleted. Each is called by nothing:

- `sendViaInteraktUnused` (`lib/whatsapp.mjs`)
- `deliverViaWhapiUnused` (`functions/whatsapp-send.mjs`)
- `planTaxInvoice`, `senderRequest` (`lib/taxInvoiceTemplate.mjs`)
- `uploadDocument` for template headers — still exported, no longer on
  any send path

## The one that would be worth doing

`whatsapp-tax-invoice.mjs` still has its own inline fetch to `SENDER_URL`
rather than calling `relaySend`. It works and it is well covered, but it
means there are two places that know the relay's wire format instead of
one.

`WHATSAPP_API_TOKEN` and `WHATSAPP_TOKEN` should also not both exist.
Neither is on a send path now, which makes collapsing them cheaper than
it was.
