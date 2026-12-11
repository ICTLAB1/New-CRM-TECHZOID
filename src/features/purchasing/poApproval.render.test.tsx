// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ToastProvider } from "../../components/Toast";
import { PoApprovalBar } from "./PoApprovalBar";

/**
 * WHO SEES WHICH BUTTON.
 *
 * Asked for: "director or admin must have option to accept or reject".
 * The decision has to be on the order itself — an Admin reading the thing
 * they are being asked to authorise should not have to find it again on
 * another screen to say yes — and it must not be on it for anybody else.
 *
 * None of this is the control: an Admin-only database function is, and
 * supabase/tests/po_approval.sql proves it refuses a salesperson and a
 * Manager. These are about the screen telling the truth, so that nobody
 * is offered a button that will throw when they press it.
 */

const requestPoApproval = vi.fn(async () => "appr-1");
const decidePoApproval = vi.fn(async () => undefined);
const withdrawPoApproval = vi.fn(async () => undefined);
let queue: Array<Record<string, unknown>> = [];
let readBack = { approvalState: "pending", approvedAt: null, approvalRef: null, approvedByName: null };

vi.mock("../../data/poApproval", async () => {
  const real = await vi.importActual<typeof import("../../data/poApproval")>("../../data/poApproval");
  return {
    ...real,
    requestPoApproval: (...a: unknown[]) => requestPoApproval(...(a as [])),
    decidePoApproval: (...a: unknown[]) => decidePoApproval(...(a as [])),
    withdrawPoApproval: (...a: unknown[]) => withdrawPoApproval(...(a as [])),
    poApprovalQueue: vi.fn(async () => queue),
    readPoApproval: vi.fn(async () => readBack),
  };
});

const mount = (doc: Record<string, unknown>, role: string) =>
  render(
    <ToastProvider>
      <PoApprovalBar
        doc={{ id: "po-1", number: "TZ/PO/2026-27/0001", ...doc }}
        companyId="co-1"
        role={role}
        onChanged={() => { /* the editor merges it; not this test's subject */ }}
      />
    </ToastProvider>,
  );

beforeEach(() => {
  queue = [];
  requestPoApproval.mockClear();
  decidePoApproval.mockClear();
  withdrawPoApproval.mockClear();
});
afterEach(cleanup);

describe("what a salesperson is offered", () => {
  it("can send an unapproved order for approval, and cannot decide it", () => {
    mount({ approvalState: "draft" }, "Sales");
    expect(screen.getByRole("button", { name: /send for approval/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^reject$/i })).toBeNull();
  });

  it("is told, in a sentence, that it cannot go out yet", () => {
    mount({ approvalState: "draft" }, "Sales");
    expect(screen.getByText(/approved by an Admin before it goes to the supplier/i)).toBeTruthy();
  });

  it("can take a pending request back", async () => {
    queue = [{ id: "appr-1", poId: "po-1", state: "pending", requestedAt: "", poNumber: "" }];
    mount({ approvalState: "pending" }, "Sales");
    const back = await screen.findByRole("button", { name: /withdraw request/i });
    fireEvent.click(back);
    await waitFor(() => expect(withdrawPoApproval).toHaveBeenCalledWith("appr-1"));
  });

  it("is offered nothing at all once it is approved", () => {
    mount({ approvalState: "approved", approvedByName: "Abhinav Jain" }, "Sales");
    expect(screen.queryByRole("button", { name: /send for approval/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /withdraw/i })).toBeNull();
    expect(screen.getByText(/Authorised by Abhinav Jain/i)).toBeTruthy();
  });

  it("reads the Admin's reason when it was turned down", () => {
    queue = [{
      id: "appr-0", poId: "po-1", state: "rejected", requestedAt: "",
      decisionNote: "Get a second quote from Redington first.", poNumber: "",
    }];
    mount({ approvalState: "rejected" }, "Sales");
    return waitFor(() =>
      expect(screen.getByText(/Get a second quote from Redington first/)).toBeTruthy());
  });
});

describe("what an Admin is offered", () => {
  it("can approve or reject a pending order from the order itself", async () => {
    queue = [{ id: "appr-1", poId: "po-1", state: "pending", requestedAt: "", poNumber: "" }];
    mount({ approvalState: "pending" }, "Admin");
    expect(await screen.findByRole("button", { name: /^approve$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeTruthy();
  });

  it("cannot reject without saying why", async () => {
    queue = [{ id: "appr-1", poId: "po-1", state: "pending", requestedAt: "", poNumber: "" }];
    mount({ approvalState: "pending" }, "Admin");
    fireEvent.click(await screen.findByRole("button", { name: /^reject$/i }));
    /* The one inside the dialog, which is the second by now. The server
       refuses an empty reason too — this stops the round trip. */
    const confirm = screen.getAllByRole("button", { name: /^reject$/i }).at(-1)!;
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
  });

  it("authorises its own order as it raises it, and says so", () => {
    /* An Admin raising a purchase order is the approving authority.
       Making them press Send-for-approval and then Approve would be
       theatre, and a company with one Admin could never issue one. */
    mount({ approvalState: "draft" }, "Admin");
    expect(screen.getByRole("button", { name: /authorise this order/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /send for approval/i })).toBeNull();
  });
});

describe("a Manager", () => {
  it("raises orders like anyone else and decides nothing", async () => {
    /* Manager is privileged elsewhere in this CRM — it reads and edits
       other people's records. Reading is not spending. */
    queue = [{ id: "appr-1", poId: "po-1", state: "pending", requestedAt: "", poNumber: "" }];
    mount({ approvalState: "pending" }, "Manager");
    await waitFor(() => expect(screen.getByRole("button", { name: /withdraw request/i })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^approve$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^reject$/i })).toBeNull();
  });
});
