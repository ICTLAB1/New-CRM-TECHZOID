// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * A quotation to a UAE customer, in the dialog it actually goes out from.
 *
 * ASKED FOR: it leaves from the salesperson's own @techzoid.ae address
 * with the other UAE colleague copied, and the same the other way round.
 *
 * The rules themselves are pinned in domain/customers/branchSender. What
 * is pinned HERE is that the dialog obeys them: the right mailbox is
 * selected before anybody presses send, the colleague is in the Cc box
 * where it can be seen and edited, and the one dangerous case — no .ae
 * mailbox connected — is said out loud instead of going out quietly from
 * the Indian company.
 *
 * The two techzoid.ae addresses are the ones the CRM ships with. Every
 * other name, customer and figure is invented.
 */

const accounts = vi.fn();
vi.mock("../../data/outreach", async () => {
  const real = await vi.importActual<typeof import("../../data/outreach")>("../../data/outreach");
  return { ...real, mySendingAccounts: () => accounts() };
});

const { DocumentActions } = await import("./DocumentActions");
const { ToastProvider } = await import("../../components/Toast");
const { buildDocumentModel } = await import("../../domain/documents/model");
const { computeDocument } = await import("../../domain/tax/compute");
const { newQuotation } = await import("../../domain/documents/create");
const { DEFAULT_DOC_TEMPLATE } = await import("../../domain/documents/template");

const VIKAS_AE = { id: "mb-ae-v", email: "vikas.g@techzoid.ae" };
const VIKAS_IN = { id: "mb-in-v", email: "hr.vikas@techzoidtechnologies.com" };
const ABHINAV_AE = { id: "mb-ae-a", email: "abhinav.jain@techzoid.ae" };

const settings = { company: { name: "TechZoid Technologies Private Limited" } } as Record<string, unknown>;

const docFor = (country: string) => {
  const base = newQuotation({ settings: settings as never, user: { id: "u1", name: "Vikas G" } as never });
  return {
    ...base,
    number: "TZ/QT/26-27/0012",
    billName: "TEST Gulf Trading FZ-LLC - ignore",
    billEmail: "buyer@example.test",
    billCountry: country,
    currency: country === "India" ? "INR" : "AED",
    items: [{ id: "a", desc: "Laptop", qty: 2, rate: 5000, disc: 0, gst: 0, unit: "Nos" }],
  };
};

const mount = (country: string, mailboxes: { id: string; email: string }[]) => {
  accounts.mockResolvedValue(mailboxes);
  const doc = docFor(country) as never;
  const totals = computeDocument(doc, "Delhi");
  render(
    <ToastProvider>
      <DocumentActions
        api={{ sendEmail: vi.fn(async () => ({})) } as never}
        doc={doc}
        docType="quotation"
        model={buildDocumentModel({ doc, docType: "quotation", settings, totals, template: DEFAULT_DOC_TEMPLATE } as never)}
        rows={totals.rows}
        totals={totals}
        settings={settings}
        currentUser={{ id: "u1", name: "Vikas G", email: "hr.vikas@techzoidtechnologies.com" }}
      />
    </ToastProvider>,
  );
};

const openEmail = async () => {
  fireEvent.click(screen.getByRole("button", { name: /Send quote to customer/i }));
  await waitFor(() => expect(screen.getByLabelText(/^Copy to/i)).toBeTruthy());
};

const cc = () => (screen.getByLabelText(/^Copy to/i) as HTMLInputElement).value;
const from = () => (screen.getByLabelText(/Send from/i) as HTMLSelectElement).value;

beforeEach(() => accounts.mockReset());
afterEach(cleanup);

describe("a quotation to a UAE customer", () => {
  it("OPENS ON THE SENDER'S OWN .ae MAILBOX", async () => {
    mount("United Arab Emirates", [VIKAS_IN, VIKAS_AE]);
    await openEmail();
    await waitFor(() => expect(from()).toBe(VIKAS_AE.id));
  });

  it("copies the other person in that branch, where it can be seen", async () => {
    mount("United Arab Emirates", [VIKAS_IN, VIKAS_AE]);
    await openEmail();
    await waitFor(() => expect(cc()).toContain("abhinav.jain@techzoid.ae"));
    /* And not the sender on their own email. */
    expect(cc()).not.toContain("vikas.g@techzoid.ae");
  });

  it("WORKS THE OTHER WAY ROUND, with no second rule", async () => {
    mount("United Arab Emirates", [ABHINAV_AE]);
    await openEmail();
    await waitFor(() => expect(from()).toBe(ABHINAV_AE.id));
    expect(cc()).toContain("vikas.g@techzoid.ae");
    expect(cc()).not.toContain("abhinav.jain@techzoid.ae");
  });

  it("SAYS SO WHEN THERE IS NO .ae MAILBOX, rather than going out quietly", async () => {
    /* The failure that costs money: a Dubai customer quoted by the
       Indian company, discovered when they reply. */
    mount("United Arab Emirates", [VIKAS_IN]);
    await openEmail();
    await waitFor(() => expect(screen.getByText(/no techzoid\.ae mailbox of your own connected/)).toBeTruthy());
    /* Still sendable, and the colleague is still copied. */
    expect(from()).toBe("");
    expect(cc()).toContain("abhinav.jain@techzoid.ae");
  });

  it("lets the sender change it back, and does not put it straight", async () => {
    /* A pre-fill that cannot be overridden is a rule, and the one case
       no table encodes is the exception somebody is looking at. */
    mount("United Arab Emirates", [VIKAS_IN, VIKAS_AE]);
    await openEmail();
    await waitFor(() => expect(from()).toBe(VIKAS_AE.id));
    fireEvent.change(screen.getByLabelText(/Send from/i), { target: { value: VIKAS_IN.id } });
    await waitFor(() => expect(from()).toBe(VIKAS_IN.id));
  });
});

describe("whose name the customer sees", () => {
  it("SIGNS THE NOTE WITH THE PERSON SENDING IT, not the one who prepared it", async () => {
    /* REPORTED: "when it is going from vikas then why my name is
       appearing in bottom". The covering note was signed by the
       document's preparer while the signature block underneath carried
       the sender — two names on one email, and the customer left to
       work out who they were dealing with. */
    accounts.mockResolvedValue([VIKAS_IN]);
    const doc = { ...(docFor("India") as Record<string, unknown>), preparedBy: "Somebody Else" } as never;
    const totals = computeDocument(doc, "Delhi");
    render(
      <ToastProvider>
        <DocumentActions
          api={{ sendEmail: vi.fn(async () => ({})) } as never}
          doc={doc}
          docType="quotation"
          model={buildDocumentModel({ doc, docType: "quotation", settings, totals, template: DEFAULT_DOC_TEMPLATE } as never)}
          rows={totals.rows}
          totals={totals}
          settings={settings}
          currentUser={{ id: "u1", name: "Vikas G", email: "hr.vikas@techzoidtechnologies.com" }}
        />
      </ToastProvider>,
    );
    await openEmail();
    const body = (screen.getByLabelText(/^Message/i) as HTMLTextAreaElement).value;
    expect(body).toContain("Vikas G");
    expect(body).not.toContain("Somebody Else");
  });
});

describe("when the branch mailbox is refused", () => {
  it("SAYS WHAT TO DO, rather than leaving a red box nobody can act on", async () => {
    /* The From was chosen by the rule, not by the person. A refusal
       naming a mailbox they never picked is a dead end unless it says
       how to get past it — and switching it for them would change which
       address the customer sees, behind their back. */
    const { IntegrationError } = await import("../../integrations/api");
    accounts.mockResolvedValue([VIKAS_IN, VIKAS_AE]);
    const doc = docFor("United Arab Emirates") as never;
    const totals = computeDocument(doc, "Delhi");
    render(
      <ToastProvider>
        <DocumentActions
          api={{ sendEmail: vi.fn(async () => { throw new IntegrationError("Could not check that you may send from that mailbox. Try again.", 500); }) } as never}
          doc={doc}
          docType="quotation"
          model={buildDocumentModel({ doc, docType: "quotation", settings, totals, template: DEFAULT_DOC_TEMPLATE } as never)}
          rows={totals.rows}
          totals={totals}
          settings={settings}
          currentUser={{ id: "u1", name: "Vikas G", email: "hr.vikas@techzoidtechnologies.com" }}
        />
      </ToastProvider>,
    );
    await openEmail();
    await waitFor(() => expect(from()).toBe(VIKAS_AE.id));
    fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));

    await waitFor(() => expect(screen.getByText(/Could not check that you may send/)).toBeTruthy());
    /* Scoped to the refusal itself: the address is also in the picker,
       and finding it there would prove nothing. */
    const said = screen.getByText(/Could not check that you may send/).textContent ?? "";
    expect(said).toContain("Change “Send from” to your own mailbox");
    expect(said).toContain("vikas.g@techzoid.ae");
    expect(said).toContain("United Arab Emirates");
  });

});

describe("a quotation to an Indian customer", () => {
  it("IS LEFT EXACTLY AS IT WAS", async () => {
    /* No UAE address on it anywhere, and the From untouched. */
    mount("India", [VIKAS_IN, VIKAS_AE]);
    await openEmail();
    await waitFor(() => expect(screen.getByLabelText(/Send from/i)).toBeTruthy());
    expect(from()).toBe("");
    expect(cc()).not.toContain("techzoid.ae");
    expect(screen.queryByText(/mailbox connected/)).toBe(null);
  });
});
