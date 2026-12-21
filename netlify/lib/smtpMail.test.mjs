import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SMTPServer } from "smtp-server";
import { randomBytes } from "node:crypto";

process.env.TENANT_SECRET_KEY = randomBytes(32).toString("hex");
const { cleanConfig, sealPassword, sendViaSmtp, verifySmtp, explainSmtpError } = await import("./smtpMail.mjs");
const { sendMail } = await import("./mailer.mjs");

let server; let port; const got = [];
beforeAll(async () => {
  server = new SMTPServer({
    secure: false, authOptional: false, disabledCommands: ["STARTTLS"], allowInsecureAuth: true,
    onAuth(auth, _s, cb) { auth.username === "me@shop.in" && auth.password === "app-pass" ? cb(null, { user: 1 }) : cb(Object.assign(new Error("bad"), { responseCode: 535 })); },
    onData(stream, session, cb) { let d = ""; stream.on("data", (c) => (d += c)); stream.on("end", () => { got.push({ to: session.envelope.rcptTo.map((r) => r.address), from: session.envelope.mailFrom.address, data: d }); cb(); }); },
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.server.address().port;
});
afterAll(() => new Promise((r) => server.close(r)));

/* Plain SMTP to a local test server: "starttls" off via ignoreTLS is not
   exposed, so these rows use security "ssl"=false through a tiny shim. */
const row = (over = {}) => ({
  id: "11111111-1111-1111-1111-111111111111", scope: "personal", provider: "other",
  email: "me@shop.in", display_name: "Me at Shop", host: "127.0.0.1", port, security: "plain",
  username: "me@shop.in", password_sealed: sealPassword("11111111-1111-1111-1111-111111111111", "app-pass"), ...over,
});

describe("SMTP mailboxes", () => {
  it("fills in a known provider's server", () => {
    const c = cleanConfig({ provider: "gmail", email: "Me@Gmail.com", password: "x" });
    expect(c).toMatchObject({ host: "smtp.gmail.com", port: 465, security: "ssl", username: "me@gmail.com" });
  });
  it("refuses a missing server for Other", () => {
    expect(() => cleanConfig({ provider: "other", email: "a@b.in" })).toThrow(/SMTP server/);
  });
  it("explains a wrong Gmail password in plain words", () => {
    expect(explainSmtpError({ code: "EAUTH" }, { provider: "gmail" })).toMatch(/App Password/);
  });
  it("signs in and sends with the sealed password, attachment included", async () => {
    const out = await sendViaSmtp(row(), { to: "buyer@client.in", subject: "Quote Q-1", message: "Please find attached.", replyTo: "rep@shop.in",
      attachment: { name: "Q-1.pdf", base64: Buffer.from("%PDF-1.4").toString("base64") } });
    expect(out).toMatchObject({ ok: true, via: "smtp", from: "me@shop.in" });
    const m = got.at(-1);
    expect(m.to).toEqual(["buyer@client.in"]);
    expect(m.data).toContain("Subject: Quote Q-1");
    expect(m.data).toContain("Reply-To: rep@shop.in");
    expect(m.data).toContain('filename=Q-1.pdf');
  });
  it("reports a rejected password without throwing", async () => {
    const out = await verifySmtp({ host: "127.0.0.1", port, security: "plain", username: "me@shop.in", password: "wrong" });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/did not accept/);
  });
  it("a person's SMTP mailbox is used by the CRM's normal send when they have no Microsoft mailbox", async () => {
    const r = row();
    const admin = { from: (table) => ({
      select: () => ({ eq: (k, v) => ({ eq: () => ({ maybeSingle: async () => ({ data: table === "smtp_mail_accounts" ? r : null }) }),
        maybeSingle: async () => ({ data: null }) }) }),
    }) };
    const before = got.length;
    const out = await sendMail({ admin, userId: "u1", to: "buyer@client.in", subject: "Hello", message: "Hi" });
    expect(out.ok).toBe(true);
    expect(out.via).toBe("smtp");
    expect(got.length).toBe(before + 1);
  });
});
