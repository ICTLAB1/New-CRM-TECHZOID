# Which WhatsApp back-end is which

Four send paths exist, under four different environment-variable names.
That is a trap: a key set under one name does nothing for the others, and
the tax invoice bug was exactly this — the key being set was not the key
being read.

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

## The four back-ends

| Path | Env | Status |
|---|---|---|
| **The WhatsApp Sender relay** — `whatsapp-tax-invoice.mjs` → `wa.techzoidtechnologies.com/api/v1/send` | `WA_SENDER_API_KEY`, plus `CRM_PUBLIC_URL` and `JWT_SECRET` for the header link | **Live, and the chosen transport for invoices.** Deliberate: the Sender logs every outbound message into the admin's chat panel. A direct Meta send would reach the customer and appear nowhere internally. |
| **Meta Graph API** — `lib/whatsappMeta.mjs` | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WABA_ID` | **Live and widely used** — `whatsappSender.mjs`, `whatsappConsent.mjs`, `whatsapp-profile-send.mjs`, `whatsapp-notify.mjs`, and `lib/whatsapp.mjs` itself. Not to be removed. |
| **whapi.cloud** — `functions/whatsapp-send.mjs` | `WHATSAPP_API_TOKEN` | **Live**, called from the browser via `src/integrations/api.ts` (`post("whatsapp-send", …)`) for free-text messages. Note the name: `WHATSAPP_API_TOKEN` here, `WHATSAPP_TOKEN` for Graph. Two variables, one letter apart, different services. |
| **Interakt** — `lib/whatsapp.mjs` | `INTERAKT_API_KEY` | Used by `paymentSender.mjs` and `followups-run.mjs`. It also imports `whatsappMeta.mjs`, so it is a layer over Graph rather than a fourth service in its own right. |

## Dead, and marked as such

`lib/taxInvoiceTemplate.mjs` still exports `planTaxInvoice` and
`senderRequest`. Nothing calls them — the relay body is now built by
`senderBody()` in `invoiceWhatsApp.mjs`, which routes by currency, and
the old pair did not. `SENDER_URL` and `invoiceFilename` from that module
are still used. The file carries a note saying so.

## The one that would be worth doing

`WHATSAPP_API_TOKEN` and `WHATSAPP_TOKEN` should not both exist. Picking
one name and aliasing the other would remove the trap entirely — but it
touches a live free-text send path, so it is listed here rather than done
in passing.
