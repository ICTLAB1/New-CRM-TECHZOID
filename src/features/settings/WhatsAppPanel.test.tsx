// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import type { WhatsAppStatus } from "../../data/whatsappStatus";

/**
 * What the WhatsApp panel says about where each message stands at Meta.
 *
 * THE LINE THIS FILE EXISTS FOR read "Neither {metaName} nor {legacyName}
 * is ready at Meta" whenever neither was approved — including when Meta had
 * not been reached at all. That was wrong twice over: it asserted something
 * nobody had checked, sending somebody into the WhatsApp Manager after a
 * problem that may not exist, and because the rows shown while Meta is
 * unreachable carry no names, it rendered as "Neither  nor  is ready at
 * Meta." — two empty gaps, which reads as a broken screen.
 *
 * So these tests are about telling three different things apart: still
 * asking, could not ask, and asked and this is the answer.
 */

vi.mock("../../data/whatsappStatus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../data/whatsappStatus")>()),
  whatsappStatus: vi.fn(),
}));
vi.mock("../../data/functions", () => ({ fnUrl: (n: string) => `https://example.invalid/api/${n}` }));

const { whatsappStatus } = await import("../../data/whatsappStatus");
const { WhatsAppPanel } = await import("./WhatsAppPanel");

const template = (over: Partial<WhatsAppStatus["templates"][number]> = {}) => ({
  name: "renewal_reminder",
  label: "Renewal reminder",
  when: "60, 30 and 7 days before a subscription renews",
  autoKey: "renewalReminder",
  blanks: 3,
  approved: false,
  problem: "",
  metaName: "renewal_reminder_v2",
  legacyName: "renewal_reminder",
  legacyApproved: false,
  footer: "Automated message. Reply here or ask your salesperson.",
  ...over,
});

const statusWith = (over: Partial<WhatsAppStatus> = {}): WhatsAppStatus => ({
  configured: true,
  verifyTokenSet: true,
  signatureChecked: true,
  error: "",
  templates: [template()],
  ...over,
} as WhatsAppStatus);

const show = () => render(
  <ToastProvider>
    <WhatsAppPanel settings={{}} canEdit companyId="c1" onChange={() => {}} />
  </ToastProvider>,
);

afterEach(() => { cleanup(); vi.mocked(whatsappStatus).mockReset(); });

describe("when Meta cannot be reached", () => {
  it("DOES NOT CLAIM THE MESSAGE IS NOT READY — it says it does not know", async () => {
    /* The bug. A failed connection is not an unapproved template, and
       saying so sends somebody hunting for a problem that may not exist. */
    vi.mocked(whatsappStatus).mockRejectedValue(new Error("network down"));
    show();
    /* Every row says it, one per template, so this is getAllByText. */
    await waitFor(() => expect(screen.getAllByText(/could not be reached/i).length).toBeGreaterThan(0));
    expect(screen.queryByText(/Neither/)).toBeNull();
    expect(screen.queryByText(/is ready at Meta/)).toBeNull();
  });

  it("PRINTS NO EMPTY NAME BOXES", async () => {
    /* "Neither  nor  is ready at Meta." — the rows shown while Meta is
       unreachable carry no names, because the _v2 name is derived on the
       server. Two empty <code> boxes read as a broken screen. */
    vi.mocked(whatsappStatus).mockResolvedValue(null);
    const { container } = show();
    await waitFor(() => expect(screen.getAllByText(/could not be reached/i).length).toBeGreaterThan(0));
    for (const code of Array.from(container.querySelectorAll("code"))) {
      expect(code.textContent?.trim(), "an empty <code> box is on screen").toBeTruthy();
    }
  });

  it("still lets the switches be set, which is the point of the fallback rows", async () => {
    vi.mocked(whatsappStatus).mockResolvedValue(null);
    show();
    await waitFor(() => expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0));
  });
});

describe("while it is still asking", () => {
  it("SAYS IT IS ASKING, rather than answering for Meta", async () => {
    /* A pending check is not a failed one either. */
    vi.mocked(whatsappStatus).mockReturnValue(new Promise(() => {}));
    show();
    await waitFor(() => expect(screen.getAllByText(/Asking Meta/i).length).toBeGreaterThan(0));
    expect(screen.queryByText(/could not be reached/i)).toBeNull();
    expect(screen.queryByText(/Neither/)).toBeNull();
  });
});

describe("once Meta has answered", () => {
  it("names the template it is sending as", async () => {
    vi.mocked(whatsappStatus).mockResolvedValue(statusWith({
      templates: [template({ approved: true })],
    }) as WhatsAppStatus);
    show();
    await waitFor(() => expect(screen.getByText(/Sending as/)).toBeTruthy());
    expect(screen.getByText("renewal_reminder_v2")).toBeTruthy();
  });

  it("says which older name it is falling back to meanwhile", async () => {
    vi.mocked(whatsappStatus).mockResolvedValue(statusWith({
      templates: [template({ approved: false, legacyApproved: true })],
    }) as WhatsAppStatus);
    show();
    await waitFor(() => expect(screen.getByText(/is not approved yet/)).toBeTruthy());
  });

  it("DOES say neither is ready when Meta has actually said so", async () => {
    /* The sentence is right in this one case, and must survive: Meta
       answered, and it holds neither version. Naming them is what somebody
       types into the WhatsApp Manager to find them. */
    vi.mocked(whatsappStatus).mockResolvedValue(statusWith({
      templates: [template({ approved: false, legacyApproved: false })],
    }) as WhatsAppStatus);
    show();
    await waitFor(() => expect(screen.getByText(/Neither/)).toBeTruthy());
    expect(screen.getByText("renewal_reminder_v2")).toBeTruthy();
  });

  it("FILLS IN A MISSING HALF OF THE PAIR rather than leaving a gap", async () => {
    /* The case the `|| t.name` fallback actually exists for: one name known
       and the other not, which happens on a template that was never
       resubmitted. With both missing, the branch above takes over; with
       exactly one missing, this is the only thing standing between the
       reader and "Neither renewal_reminder_v2 nor  is ready at Meta."
       (Found by mutation: removing the fallback broke nothing until this
       case existed.) */
    vi.mocked(whatsappStatus).mockResolvedValue(statusWith({
      templates: [template({ metaName: "renewal_reminder_v2", legacyName: "" })],
    }) as WhatsAppStatus);
    const { container } = show();
    await waitFor(() => expect(screen.getByText(/Neither/)).toBeTruthy());
    for (const code of Array.from(container.querySelectorAll("code"))) {
      expect(code.textContent?.trim(), "an empty <code> box is on screen").toBeTruthy();
    }
    /* The CRM's own name also appears under the label, so this looks at
       the code boxes in the sentence rather than the whole row. */
    const names = Array.from(container.querySelectorAll("code")).map((c) => c.textContent);
    expect(names).toContain("renewal_reminder_v2");
    expect(names).toContain("renewal_reminder");
  });

  it("falls back to the CRM's own name rather than an empty box", async () => {
    /* Defensive: if Meta answers but a row arrives without the derived
       names, the sentence still has something true to print. */
    vi.mocked(whatsappStatus).mockResolvedValue(statusWith({
      templates: [template({ metaName: "", legacyName: "" })],
    }) as WhatsAppStatus);
    const { container } = show();
    await waitFor(() => expect(screen.getByText(/does not have this message approved/i)).toBeTruthy());
    for (const code of Array.from(container.querySelectorAll("code"))) {
      expect(code.textContent?.trim()).toBeTruthy();
    }
  });
});
