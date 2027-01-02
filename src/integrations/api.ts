import type { Diagnostics } from "../domain/integrations/diagnostics";

/**
 * Everything the browser asks the server to do on its behalf.
 *
 * One interface, because these calls all share a shape — a signed-in session,
 * a Netlify function, and an error that has to be readable by whoever is
 * standing at the screen. Screens take an implementation rather than reaching
 * for `fetch` themselves, so a panel can be rendered and tested without a
 * deployment behind it.
 */

export interface MailboxConnection {
  email: string;
  displayName: string;
  connectedAt?: string;
}

export interface EmailRequest {
  to: string;
  cc?: string;
  subject: string;
  /**
   * Which company this is being sent on behalf of.
   *
   * ONLY SO THE SERVER CAN ADD THE COMPANY PROFILE. It is checked there
   * against the sender's memberships — naming a company here does not
   * grant anything, and leaving it out costs only the profile.
   */
  companyId?: string | null;
  /**
   * Which document this email is carrying, when it is carrying one.
   *
   * ONLY SO THE SERVER CAN ADD THE FILES SOMEBODY CLIPPED TO IT. The
   * server reads the files filed against this record and nothing else —
   * no path, no bucket, no URL crosses the wire — so naming a document
   * here cannot reach a file the sender could not already open.
   */
  docType?: string | null;
  docId?: string | null;
  /**
   * Which legal arm is sending, so the right company profile rides along.
   *
   * The browser works it out from the customer's country with the same
   * rule that chose the letterhead, so the attachment and the document
   * can never name two different companies. The server checks the shape
   * of it and falls back to the default arm, because the worst this can
   * do is fetch a profile of the sender's own company.
   */
  arm?: string | null;
  /**
   * Which customer this is going to, when it is one of ours.
   *
   * ONLY SO THE SERVER CAN TELL A FIRST EMAIL FROM A LATER ONE. The
   * company profile is a long marketing PDF that earns its place on an
   * introduction and is dead weight on the fourth revision of the same
   * quotation, so the server attaches it once per customer and never
   * again. Absent — a pasted address, somebody not in the CRM yet — the
   * server cannot tell, and treats the message as an introduction.
   */
  customerId?: string | null;
  /** The plain-text version. Always sent: some clients prefer it, spam
   *  filters score a message without one worse, and it is what a screen
   *  reader reads. */
  message: string;
  /** The designed version. When present the message goes out as HTML with
   *  `message` as its fallback, rather than as bare text. */
  html?: string;
  /** Where a reply should go. Set to the salesperson's own address so a
   *  customer replying to a message sent through the shared company mailbox
   *  still reaches the person who quoted them. */
  replyTo?: string;
  /**
   * Which connected mailbox to send from. Absent means the sender's own.
   *
   * AN ID, NEVER AN ADDRESS. The browser offers only the mailboxes this
   * person may use, but a picker is a convenience and not a permission
   * check: the server asks may_send_from (supabase/073), the same rule the
   * picker's list is built from, and refuses anything else.
   */
  fromAccountId?: string | null;
  attachment?: { base64: string; filename: string } | null;
}

export interface EmailResult {
  via: "microsoft" | "resend";
  from?: string;
  /**
   * Files that were meant to ride along and did not.
   *
   * ON A SUCCESSFUL SEND. The email went; something attached to the
   * document did not go with it, because it was too large or could not be
   * read. The person who clipped it there is the only one who can decide
   * what to do, so this is put in front of them rather than logged.
   */
  skippedAttachments?: { name: string; reason: string }[];
}

/**
 * One finished message in a company-profile send.
 *
 * The browser renders these — see src/domain/outreach/profileMail.ts — and
 * the server sends what it is given, one message per entry, with the stored
 * profile attached. There is deliberately no attachment field here: the file
 * the server attaches is the one an Admin uploaded, not one a browser can
 * name.
 */
export interface ProfileMessageRequest {
  email: string;
  /** The customer this goes to, when it is one of ours. */
  customerId?: string;
  /** Who they are, for the log row. */
  label?: string;
  subject: string;
  message: string;
  html?: string;
}

export interface ProfileSendResult {
  sent: number;
  failed: number;
  attachment: { name: string; bytes: number };
  /**
   * Seconds to wait before the rest of the list can go, when Microsoft
   * limited how much this mailbox may upload. 0 when it did not happen.
   *
   * NOT A LIMIT THE CRM IMPOSES. Outlook caps the BYTES one mailbox may
   * upload in a short window — about 150 MB in five minutes — and a
   * mailshot carrying a 2 MB profile reaches it in roughly fifty
   * messages. The screen waits this out and carries on, rather than
   * reporting everybody after that point as a failure.
   */
  throttledFor?: number;
  results: Array<{
    email: string;
    customerId: string | null;
    ok: boolean;
    via: string;
    from: string | null;
    error: string | null;
    retryable: boolean;
  }>;
}

/** One piece of a WhatsApp broadcast, as the server answers it. */
export interface WhatsAppBroadcastResult {
  sent: number;
  failed: number;
  attachment: { name: string; bytes: number };
  results: Array<{
    /** One of the two, depending on how this recipient was chosen. */
    customerId?: string;
    phone?: string;
    label?: string;
    ok: boolean;
    error: string | null;
  }>;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TeamMemberInput {
  email: string;
  password: string;
  name: string;
  role: string;
  /** Their own job title, for the signature on email they send. */
  designation?: string;
  /** Their own mobile, for the same signature. */
  phone?: string;
  /** The company they are being hired into — whichever is on screen. The
   *  server verifies the caller may staff it before using it. */
  companyId?: string;
}

export interface CreatedMember {
  userId: string;
  /** The company they were added to, when there was one. Reported so the
   *  screen can say where they landed rather than leaving it to be guessed. */
  joinedCompany?: string;
  emailSent: boolean;
  /** Present when the account was created but the welcome email wasn't sent.
   *  Not an error — the account is real either way. */
  emailError?: string | null;
  warning?: string | null;
  /** Under Microsoft sign-in: what the admin still has to do, if anything. */
  note?: string | null;
}

/** What an Admin is asking to do to a customer's sign-in. */
export interface CustomerLoginRequest {
  customerId: string;
  action: "status" | "set" | "disable" | "enable";
  /** A new user ID. Lower-cased and trimmed by the server. */
  userId?: string;
  /** A password the admin chose. Leave empty to have one generated. */
  password?: string;
  /** On an existing login, ask for a fresh generated password. */
  generate?: boolean;
}

/** What may be shown about a sign-in. NEVER the hash, never the password. */
export interface CustomerLoginStatus {
  userId: string;
  disabled: boolean;
  lastLoginAt: string;
  lockedUntil: string;
  createdAt: string;
}

export interface CustomerLoginResult {
  login: CustomerLoginStatus | null;
  /** Shown once, and only when we generated it. See the note above. */
  password: string;
}

export interface IntegrationsApi {
  mailbox(): Promise<MailboxConnection | null>;
  /**
   * Returns the Microsoft consent URL to send the browser to.
   *
   * `shared` connects a company mailbox (accounts@, billing@) that anybody
   * authorised may send from, rather than the signer's own. `inbox` is the
   * separate, read-only grant that lets the CRM show somebody their mail —
   * deliberately not the same consent as sending, so losing one cannot cost
   * the other.
   */
  startMailboxConnection(purpose?: "own" | "shared" | "inbox"): Promise<string>;
  /** Ids of team members who have connected a mailbox for reading. Admin only. */
  teamMailboxes(): Promise<string[]>;
  disconnectMailbox(): Promise<void>;
  diagnostics(): Promise<Diagnostics>;

  sendEmail(request: EmailRequest): Promise<EmailResult>;

  /**
   * A link to one customer's account, for a document email to carry.
   *
   * Asked for: "include a secure link instead of only an attachment."
   * The attachment stays; this is the second way in, and the one that
   * works on a phone.
   *
   * Returns "" when no link could be opened — no public address
   * configured, or the mint failed. That is not an error and must not
   * stop a send: the message goes out as it always did.
   */
  accountLink(customerId: string, label?: string): Promise<string>;
  /**
   * A customer's own sign-in — read, create, reset, turn off.
   *
   * ADMIN ONLY, and checked on the server rather than here: a browser
   * claiming to be an Admin is a browser saying something.
   *
   * The `password` in the answer is the ONE time a generated password
   * is readable. It is not stored in readable form and cannot be asked
   * for again; whoever pressed the button passes it on there and then.
   * A password the admin typed comes back as "" — it is already in
   * their hands, and echoing it would only put it in another log.
   */
  customerLogin(body: CustomerLoginRequest): Promise<CustomerLoginResult>;
  /**
   * Send the company profile to several people, one message each.
   *
   * A long list arrives in pieces (CHUNK in domain/outreach/profileMail.ts),
   * all under one `batchId`, so the progress on screen is real and a piece
   * that fails can be retried without sending the rest again.
   */
  sendCompanyProfile(request: {
    companyId: string;
    batchId: string;
    messages: ProfileMessageRequest[];
    /** A shared mailbox to send from. Absent means the sender's own.
     *  The server checks the sender may use it — see supabase/073. */
    fromAccountId?: string | null;
    /** WHICH address replies go to, never the address itself: a reply-to
     *  the client could name is a way to have the company's own mailbox
     *  invite replies elsewhere. The server resolves each of these. */
    replyTo?: "me" | "mailbox" | "company";
    /** Whether the company profile PDF rides along. Defaults to true,
     *  which is what this endpoint has always done; the New Year greeting
     *  passes false, because it is a greeting and not a brochure. */
    attach?: boolean;
  }): Promise<ProfileSendResult>;
  sendWhatsApp(to: string, message: string): Promise<void>;
  /**
   * Send the company profile to several people on WhatsApp, one message
   * each, with the PDF attached.
   *
   * `declaredConsent` is the sender saying the PASTED numbers agreed to be
   * messaged — there is no record in the CRM to carry a tick for them, and
   * nothing in a pasted list is sent without it. It says nothing about the
   * customers chosen from the list: those are judged on their own record,
   * and somebody who has not ticked the box stays refused.
   */
  broadcastCompanyProfile(request: {
    companyId: string;
    customerIds?: string[];
    numbers?: Array<{ phone: string; label: string }>;
    declaredConsent?: boolean;
  }): Promise<WhatsAppBroadcastResult>;
  ask(system: string, messages: ChatMessage[]): Promise<string>;

  createTeamMember(input: TeamMemberInput): Promise<CreatedMember>;
  updateTeamMember(userId: string, patch: { name?: string; email?: string; designation?: string; phone?: string }): Promise<void>;
  resetTeamPassword(userId: string, newPassword: string): Promise<void>;
  deleteTeamMember(userId: string): Promise<void>;

  /** Kicks off delivery of one outbound webhook event. Fire-and-forget by
   *  design — the server decides whether webhooks are even configured, and
   *  a failure here must never surface as an app error, so callers should
   *  not let a rejection here interrupt anything the user is doing. */
  sendWebhookEvent(eventKind: string, payload: Record<string, unknown>): Promise<void>;
  /** Admin-only. Generates a brand-new signing secret and returns it in
   *  plaintext — the only moment it is ever readable again.
   *
   *  "outbound" signs what the CRM sends to the website; "inbound" is what
   *  the CRM checks on what the website sends in. Two separate secrets, so
   *  rotating one never silently breaks the other direction. */
  regenerateWebhookSecret(kind?: "outbound" | "inbound" | "whatsapp"): Promise<string>;
}

/**
 * An error carrying a message meant for a person.
 *
 * The functions never return internals, so whatever arrives here is already
 * safe and already phrased as an instruction — show it as it is rather than
 * wrapping it in "Error: ".
 */
export class IntegrationError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "IntegrationError";
    this.status = status;
  }
}

import { getDb } from "../data/backend";
import { fnPath, fnToken } from "../data/functions";


async function authHeader(): Promise<Record<string, string>> {
  const token = await fnToken();
  if (!token) throw new IntegrationError("Your session has ended. Sign in again.", 401);
  return { "Content-Type": "application/json", Authorization: "Bearer " + token };
}

async function call<T>(name: string, init: RequestInit): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(fnPath(name), init);
  } catch {
    /* A network failure, not a refusal. Say which, because "try again" is
       right for one and wrong for the other. */
    throw new IntegrationError("Couldn't reach the server. Check your connection and try again.", 0);
  }
  const payload = await resp.json().catch(() => ({}) as Record<string, unknown>);
  if (!resp.ok) {
    const message = typeof payload.error === "string" ? payload.error : "That didn't work. Please try again.";
    throw new IntegrationError(message, resp.status);
  }
  return payload as T;
}

async function post<T>(name: string, body: unknown): Promise<T> {
  return call<T>(name, { method: "POST", headers: await authHeader(), body: JSON.stringify(body ?? {}) });
}

/** The real thing: Supabase for what row-level security already guards,
 *  Netlify functions for everything needing a secret. */
export function netlifyApi(): IntegrationsApi {
  const adminCall = <T>(action: string, body: Record<string, unknown> = {}) =>
    /* Not "admin-users": the Functions host reserves paths starting with
       "admin" (see ROUTES in api/src/functions/netlifyBridge.mjs). */
    post<T>("team-accounts", { action, ...body });

  return {
    async mailbox() {
      /* WHOEVER IS SIGNED IN, BY WHICHEVER SIGN-IN IS LIVE. This asked
         Supabase directly, which on Azure knows nobody — so every mailbox
         read as "Not connected" even straight after connecting it. */
      const { currentSession } = await import("../data/session");
      const { getDb } = await import("../data/backend");
      const session = await currentSession();
      const id = session?.user?.id;
      if (!id) return null;
      /* Read directly: the row is the user's own, and the policy on
         ms_mail_accounts is what makes that safe. The refresh token column
         is never selected — the browser has no use for it. */
      const { data } = await getDb()
        .from("ms_mail_accounts")
        .select("ms_email, ms_display_name, updated_at")
        .eq("user_id", id)
        .maybeSingle();
      const row = data as { ms_email?: string | null; ms_display_name?: string | null; updated_at?: string | null } | null;
      if (!row) return null;
      return {
        email: row.ms_email ?? "",
        displayName: row.ms_display_name ?? "",
        connectedAt: row.updated_at ?? undefined,
      };
    },

    /**
     * Which team members have connected a mailbox for READING. Admin only,
     * enforced on the server — a boolean per person, never an address and
     * never a token.
     */
    async teamMailboxes(): Promise<string[]> {
      const { connected } = await post<{ connected: string[] }>("team-mailboxes", {});
      return Array.isArray(connected) ? connected : [];
    },

    async startMailboxConnection(purpose: "own" | "shared" | "inbox" = "own") {
      const { url } = await post<{ url: string }>("ms-oauth-start", { purpose });
      return url;
    },

    async disconnectMailbox() {
      const { currentSession } = await import("../data/session");
      const { getDb } = await import("../data/backend");
      const session = await currentSession();
      const id = session?.user?.id;
      if (!id) throw new IntegrationError("Your session has ended. Sign in again.", 401);
      const { error } = await getDb().from("ms_mail_accounts").delete().eq("user_id", id);
      if (error) throw new IntegrationError("Couldn't disconnect the mailbox. Try again in a moment.", 500);
    },

    async diagnostics() {
      return call<Diagnostics>("ms-diagnostics", { method: "GET", headers: await authHeader() });
    },

    async customerLogin(body) {
      /* NOT swallowed, unlike accountLink. An admin pressing "reset
         password" has to know whether it worked — telling them it did
         when it did not would have them read a dead password down the
         phone. */
      const out = await post<CustomerLoginResult>("customer-credentials", body);
      return { login: out.login ?? null, password: out.password ?? "" };
    },

    async accountLink(customerId, label) {
      try {
        const { url } = await post<{ url: string }>("account-link", { customerId, label });
        return typeof url === "string" ? url : "";
      } catch {
        /* SWALLOWED ON PURPOSE. A quotation must not fail to send
           because a convenience link could not be minted. The caller
           gets "" and composes without one. */
        return "";
      }
    },

    async sendEmail(request) {
      return post<EmailResult>("email-send", {
        to: request.to,
        cc: request.cc,
        subject: request.subject,
        message: request.message,
        html: request.html,
        replyTo: request.replyTo,
        fromAccountId: request.fromAccountId ?? null,
        attachmentBase64: request.attachment?.base64,
        attachmentName: request.attachment?.filename,
        companyId: request.companyId ?? null,
        customerId: request.customerId ?? null,
        docType: request.docType ?? null,
        docId: request.docId ?? null,
        arm: request.arm ?? null,
      });
    },

    async sendCompanyProfile(request) {
      return post<ProfileSendResult>("profile-send", {
        companyId: request.companyId,
        batchId: request.batchId,
        messages: request.messages,
        fromAccountId: request.fromAccountId ?? null,
        replyTo: request.replyTo ?? "me",
        attach: request.attach !== false,
      });
    },

    async sendWhatsApp(to, message) {
      await post("whatsapp-send", { to, message });
    },

    async broadcastCompanyProfile(request) {
      return post<WhatsAppBroadcastResult>("whatsapp-profile-send", {
        companyId: request.companyId,
        customerIds: request.customerIds ?? [],
        numbers: request.numbers ?? [],
        declaredConsent: request.declaredConsent === true,
      });
    },

    async ask(system, messages) {
      const { text } = await post<{ text: string }>("ai-proxy", { system, messages });
      return text;
    },

    createTeamMember: (input) => adminCall<CreatedMember>("create_user", { ...input }),
    updateTeamMember: async (userId, patch) => { await adminCall("update_user", { userId, ...patch }); },
    resetTeamPassword: async (userId, newPassword) => { await adminCall("reset_password", { userId, newPassword }); },
    deleteTeamMember: async (userId) => { await adminCall("delete_user", { userId }); },

    async sendWebhookEvent(eventKind, payload) {
      await post("webhook-deliver-background", { eventKind, payload });
    },

    async regenerateWebhookSecret(kind = "outbound") {
      /* 'main' is the outbound secret's stored id, kept from the original
         migration so an existing row is not orphaned by the rename. */
      /* 'whatsapp' is the key in the Interakt callback URL; the URL itself
         is the credential there, because Interakt does not sign. */
      const p_kind = kind === "inbound" ? "inbound" : kind === "whatsapp" ? "whatsapp" : "main";
      const { data, error } = await getDb()
        .rpc("regenerate_webhook_secret", { p_kind });
      if (error) throw new IntegrationError(error.message || "Couldn't generate a new secret.", 400);
      return String(data ?? "");
    },
  };
}

/**
 * The implementation the demo build runs on.
 *
 * It refuses, and says why. A preview that pretends to send a real email to a
 * real customer is worse than one that admits it cannot: the first teaches
 * someone the button works.
 */
export function demoApi(): IntegrationsApi {
  const refuse = (what: string): never => {
    throw new IntegrationError(`${what} needs a deployed site — this preview has no server behind it.`, 501);
  };
  return {
    mailbox: async () => null,
    /* NOT refuse(). The preview has no server, and a document email in
       the preview should compose and render exactly as it does live —
       minus the link, which is what an empty string means everywhere
       else this value travels. */
    accountLink: async () => "",
    customerLogin: async () => ({ login: null, password: "" }),
    startMailboxConnection: async () => refuse("Connecting a mailbox"),
    teamMailboxes: async () => refuse("Checking who has connected a mailbox"),
    disconnectMailbox: async () => refuse("Disconnecting a mailbox"),
    diagnostics: async () => refuse("The setup check"),
    sendEmail: async () => refuse("Sending email"),
    sendCompanyProfile: async () => refuse("Sending the company profile"),
    broadcastCompanyProfile: async () => refuse("Sending the company profile on WhatsApp"),
    sendWhatsApp: async () => refuse("Sending WhatsApp messages"),
    ask: async () => refuse("The assistant"),
    createTeamMember: async () => refuse("Creating an account"),
    updateTeamMember: async () => refuse("Editing an account"),
    resetTeamPassword: async () => refuse("Resetting a password"),
    deleteTeamMember: async () => refuse("Removing an account"),

    /* Nothing leaves this browser in preview — the banner says so. A silent
       no-op is correct here (unlike `refuse`): this fires from background
       pipeline activity nobody is watching a button for, not a deliberate
       action whose failure needs explaining. */
    sendWebhookEvent: async () => {},
    regenerateWebhookSecret: async () => refuse("Generating a webhook signing secret"),
  };
}
