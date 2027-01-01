import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * What the Integrations page says about WhatsApp.
 *
 * ── WHY THIS FILE EXISTS ─────────────────────────────────────────────
 *
 * The panel described two channels that no longer send anything: Whapi
 * (WHATSAPP_API_TOKEN) and Interakt (INTERAKT_API_KEY). Every message
 * moved to the Sender relay, so an admin following these instructions
 * would set two keys, see "Connected" twice, and have a CRM that could
 * not send a thing — while the three settings that decide it were
 * described nowhere and readable only by opening /api/integration-status
 * in a browser, which always answers "Sign in required." because the
 * address bar sends no bearer token.
 *
 * A setup page that is out of date is worse than no setup page: it is
 * confidently wrong, and it costs somebody an afternoon.
 *
 * IntegrationsScreen is never mounted in tests (see the note in
 * uaeArmPanel.render.test.tsx), so these read the source and assert on
 * what it says — comments stripped first, or a test passes on a sentence
 * in a comment describing the very thing that is missing.
 */

const SCREEN = "src/features/settings/IntegrationsScreen.tsx";
const STATUS = "netlify/functions/integration-status.mjs";
const TYPE = "src/data/verification.ts";

const sourceOf = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const screen = sourceOf(SCREEN);
const panel = screen.slice(screen.indexOf("function WhatsAppPanel"));

describe("the two lines that answer the question", () => {
  it("shows the relay and the PDF links, by those names", () => {
    expect(panel).toContain("WhatsApp relay");
    expect(panel).toContain("PDF links");
  });

  it("says ready or not set, not connected", () => {
    /* "Connected" was the old word and it claimed more than it knew: a
       key being present is not WhatsApp having accepted it. */
    expect(panel).toMatch(/status\.whatsappRelay \? "ready" : "not set"/);
    expect(panel).toMatch(/status\.whatsappDocLinks \? "ready" : "not set"/);
  });

  it("reads each from its own flag, not one from the other", () => {
    /* The relay key and the document settings fail separately: plain
       messages can work while every PDF send is refused. */
    expect(panel).toMatch(/tone=\{status\.whatsappRelay \? "good" : "warn"\}/);
    expect(panel).toMatch(/tone=\{status\.whatsappDocLinks \? "good" : "warn"\}/);
  });

  it("says so plainly when it could not ask the server at all", () => {
    /* integrationStatus returns null when the session has ended or the
       preview has no backend. Reading that as "not set" would send
       somebody to Azure to fix a key that is already there. */
    expect(panel).toMatch(/cannot be read/);
  });

  it("does not claim the key works, only that it is present", () => {
    expect(panel).toMatch(/means the setting is present/);
    expect(panel).toMatch(/not that WhatsApp has accepted it/);
  });
});

describe("what it tells somebody to set", () => {
  it("names the relay key", () => {
    expect(panel).toContain("WA_SENDER_API_KEY");
  });

  it("names both of the document settings", () => {
    expect(panel).toContain("JWT_SECRET");
    expect(panel).toContain("CRM_PUBLIC_URL");
  });

  it("says the address must be https, and why", () => {
    expect(panel).toMatch(/https:\/\//);
    expect(panel).toMatch(/cross the open internet in the clear/);
  });

  it("names the host the Function App has to reach", () => {
    /* A right key and a blocked host look identical from the screen. */
    expect(panel).toContain("wa.techzoidtechnologies.com");
  });

  it("says which five messages the document settings gate", () => {
    for (const doc of ["quotation", "proforma", "receipt voucher", "tax invoice", "company profile"]) {
      expect(panel.toLowerCase()).toContain(doc);
    }
  });
});

describe("the dead channels", () => {
  it("NO LONGER TELLS ANYBODY TO SET THEM UP", () => {
    /* The whole bug. Neither key sends anything now. */
    expect(panel).not.toMatch(/Open an account with Whapi/);
    expect(panel).not.toMatch(/scan the QR code/);
    expect(panel).not.toMatch(/Get three templates approved/);
    expect(panel).not.toMatch(/Secret Key from Interakt/);
  });

  it("mentions them only to say they are finished with", () => {
    expect(panel).toMatch(/no longer used/);
    expect(panel).toMatch(/Nothing reads them now/);
  });

  it("says that only when one is actually still set", () => {
    /* Somebody who never configured them should not be told about two
       keys they have never heard of. */
    expect(panel).toMatch(/status && \(status\.whatsappDirect \|\| status\.whatsappTemplates\)/);
  });

  it("does not describe them as two separate channels to choose between", () => {
    expect(panel).not.toMatch(/two<\/strong> WhatsApp channels/);
  });
});

describe("the server agrees with the screen", () => {
  const server = sourceOf(STATUS);
  const types = sourceOf(TYPE);

  it("reports both flags the panel reads", () => {
    expect(server).toMatch(/whatsappRelay:/);
    expect(server).toMatch(/whatsappDocLinks:/);
  });

  it("declares them on the type, so a rename cannot pass silently", () => {
    expect(types).toMatch(/whatsappRelay: boolean;/);
    expect(types).toMatch(/whatsappDocLinks: boolean;/);
  });
});
