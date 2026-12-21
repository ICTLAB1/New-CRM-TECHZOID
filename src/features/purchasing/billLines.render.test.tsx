// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Capturing the supplier's own lines when a bill is filed.
 *
 * This is what makes a LINE match possible instead of a value one, and
 * it only works if somebody actually fills it in. So the lines start
 * from the order — the work is correcting the two that differ, not
 * keying all twelve — and the whole thing can be declined, because an
 * accountant with a real invoice on their desk must never be blocked
 * from recording it.
 *
 * Every supplier, part and figure below is invented.
 */

const saved = vi.fn();

vi.mock("../../data/purchaseBills", async () => {
  const real = await vi.importActual<typeof import("../../data/purchaseBills")>("../../data/purchaseBills");
  return { ...real, savePurchaseBill: (b: unknown) => saved(b) };
});
vi.mock("../../data/attachments", () => ({
  attachmentsAvailable: () => true,
  uploadAttachment: vi.fn(async () => ({ id: "att1" })),
}));

const { PurchaseBillDialog } = await import("./PurchaseBillDialog");
const { ToastProvider } = await import("../../components/Toast");

const order = {
  id: "po1",
  number: "TZ/PO/26-27/0007",
  vendorName: "TEST Alpha - ignore",
  vendorGstin: "07AAACT0000A1Z5",
  currency: "INR",
  items: [
    { id: "a", desc: "Laptop", qty: 10, rate: 50000, gst: 18 },
    { id: "b", desc: "Dock", qty: 10, rate: 5000, gst: 18 },
  ],
};

const mount = () => {
  render(
    <ToastProvider>
      <PurchaseBillDialog
        open
        order={order}
        currentUser={{ id: "u1", name: "A Tester" }}
        companyId="co1"
        api={{ sendEmail: vi.fn(async () => ({})) } as never}
        onClose={vi.fn()}
      />
    </ToastProvider>,
  );
  fireEvent.change(screen.getByLabelText(/Their invoice number/i), { target: { value: "TS/26-27/5512" } });
  fireEvent.change(screen.getByLabelText(/Taxable value/i), { target: { value: "500000" } });
  fireEvent.change(screen.getByLabelText(/Invoice total/i), { target: { value: "590000" } });
};

const file = () => fireEvent.click(screen.getByRole("button", { name: /File this invoice/i }));
const filed = () => saved.mock.calls[0]![0] as { lines?: { itemId?: string; desc: string; qty: unknown; rate: unknown }[] };

beforeEach(() => {
  saved.mockReset();
  saved.mockImplementation(async (b: Record<string, unknown>) => ({ ...b, id: "bill1" }));
});
afterEach(cleanup);

describe("the supplier's lines, on the bill", () => {
  it("STARTS FROM THE ORDER, so nobody keys twelve lines to file one bill", () => {
    mount();
    expect((screen.getByLabelText("Line 1 description") as HTMLInputElement).value).toBe("Laptop");
    expect((screen.getByLabelText("Line 2 description") as HTMLInputElement).value).toBe("Dock");
    expect((screen.getByLabelText("Line 1 quantity") as HTMLInputElement).value).toBe("10");
  });

  it("files what the order said when the supplier billed the same", async () => {
    mount();
    file();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(filed().lines).toHaveLength(2);
    expect(filed().lines![0]).toMatchObject({ itemId: "a", desc: "Laptop" });
  });

  it("keeps what was corrected", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Line 1 quantity"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Line 1 rate"), { target: { value: "56000" } });
    file();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(filed().lines![0]).toMatchObject({ qty: "12", rate: "56000" });
  });

  it("TAKES A LINE OFF, because a part shipment is billed for part", async () => {
    /* A line left on at full quantity would be read as billing ahead of
       delivery, which is the opposite of the truth. */
    mount();
    fireEvent.click(screen.getAllByRole("button", { name: "Not on this bill" })[1]!);
    file();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(filed().lines).toHaveLength(1);
    expect(filed().lines![0]!.desc).toBe("Laptop");
  });

  it("takes something the supplier added that was never ordered", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Something not on the order/ }));
    fireEvent.change(screen.getByLabelText("Line 3 description"), { target: { value: "Carry case" } });
    file();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const extra = filed().lines!.find((l) => l.desc === "Carry case")!;
    /* NO itemId: it answers nothing on the order, which is the finding. */
    expect(extra.itemId).toBeUndefined();
  });

  it("CAN BE DECLINED, AND SAYS WHAT THAT COSTS", async () => {
    /* An accountant with a real invoice in front of them must never be
       blocked from recording it. */
    mount();
    fireEvent.click(screen.getByLabelText(/Check this invoice line by line/));
    expect(screen.getByText(/the match will list it as one it could not check/)).toBeTruthy();
    file();
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(filed().lines).toBeUndefined();
  });
});
