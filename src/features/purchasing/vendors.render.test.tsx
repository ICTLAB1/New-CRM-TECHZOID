// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { VendorsScreen } from "./VendorsScreen";
import { VendorSheet } from "./VendorSheet";
import { blankVendor, type Vendor } from "../../domain/purchasing/vendor";

/**
 * The supplier master.
 *
 * The rules themselves live in domain/purchasing/vendor and are tested
 * there. What this pins is the screen's own promises: that a supplier
 * nobody can email says so BEFORE somebody tries to send them a
 * requirement, that retiring is not deleting, and that the import
 * invents nothing but the name.
 *
 * All names and figures are invented.
 */

/* The demo store in data/vendors is module state, so each test gets a
   fresh module rather than the last test's suppliers. */
const freshScreen = async () => {
  vi.resetModules();
  const mod = await import("./VendorsScreen");
  return mod.VendorsScreen;
};

const vendor = (over: Partial<Vendor> = {}): Vendor => ({
  ...blankVendor("u1", over.id ?? "v1"),
  name: "TEST Distributors - ignore",
  city: "New Delhi",
  state: "Delhi",
  brands: ["Microsoft"],
  paymentTerms: "30 days",
  contacts: [{ id: "c1", name: "A Person", email: "a@example.test", forQuotes: true }],
  ...over,
});

afterEach(cleanup);

const show = (Screen: typeof VendorsScreen, props: Partial<Parameters<typeof VendorsScreen>[0]> = {}) =>
  render(
    <ToastProvider>
      <Screen companyId="co1" currentUser={{ id: "u1", name: "Rohan Mehta", role: "Admin" }} {...props} />
    </ToastProvider>,
  );

describe("the supplier list", () => {
  it("says so when there is no supplier yet", async () => {
    const Screen = await freshScreen();
    show(Screen);
    await waitFor(() => expect(screen.getByText("No supplier yet")).toBeTruthy());
  });

  it("OFFERS THE NAMES ALREADY ON FILE, rather than an empty list on day one", async () => {
    /* An empty supplier master means the first requirement cannot be
       sent, and nobody types forty distributors in to find out whether
       the feature works. */
    const Screen = await freshScreen();
    show(Screen, {
      products: [{ vendorPrices: [{ vendor: "Ingram Micro" }, { vendor: "Redington" }] }],
      purchaseOrders: [{ vendorName: "Ingram  Micro" }, { vendorName: "Savex" }],
    });
    /* Three, not four: "Ingram  Micro" with two spaces folds into
       "Ingram Micro" — one supplier, one record to tidy. */
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Add 3 found on file/ }).length).toBeGreaterThan(0));
  });

  it("adds those names and NOTHING ELSE", async () => {
    const Screen = await freshScreen();
    show(Screen, { purchaseOrders: [{ vendorName: "Savex Technologies" }] });

    fireEvent.click((await screen.findAllByRole("button", { name: /Add 1 found on file/ }))[0]!);

    await waitFor(() => expect(screen.getByText("Savex Technologies")).toBeTruthy());
    /* No invented GSTIN, no invented contact — so it still cannot be
       asked, and the row says exactly that. */
    const row = screen.getByText("Savex Technologies").closest("tr")!;
    expect(within(row).getByText("No email yet")).toBeTruthy();
  });

  it("stops offering a name once it is a record", async () => {
    const Screen = await freshScreen();
    show(Screen, { purchaseOrders: [{ vendorName: "Savex Technologies" }] });
    fireEvent.click((await screen.findAllByRole("button", { name: /Add 1 found on file/ }))[0]!);
    await waitFor(() => expect(screen.getByText("Savex Technologies")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /found on file/ })).toBeNull();
  });
});

describe("retiring a supplier", () => {
  it("IS NOT DELETING ONE", async () => {
    /* Three years of purchase orders name a distributor. */
    const Screen = await freshScreen();
    show(Screen, { purchaseOrders: [{ vendorName: "Savex Technologies" }] });
    fireEvent.click((await screen.findAllByRole("button", { name: /Add 1 found on file/ }))[0]!);
    await waitFor(() => expect(screen.getByText("Savex Technologies")).toBeTruthy());

    fireEvent.click(within(screen.getByText("Savex Technologies").closest("tr")!)
      .getByRole("button", { name: "Retire" }));
    const confirm = screen.getByRole("dialog");
    expect(within(confirm).getByText(/Nothing already raised against them changes/)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Retire" }));

    /* Gone from "In use"… */
    await waitFor(() => expect(screen.queryByText("Savex Technologies")).toBeNull());
    /* …and still there under "Retired". */
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "retired" } });
    await waitFor(() => expect(screen.getByText("Savex Technologies")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Put back" })).toBeTruthy();
  });
});

describe("one supplier's record", () => {
  const sheet = (v: Vendor, onSave = vi.fn()) => {
    render(
      <ToastProvider>
        <VendorSheet open vendor={v} isNew={false} onSave={onSave} onClose={vi.fn()} />
      </ToastProvider>,
    );
    return onSave;
  };

  it("SAYS A SUPPLIER CANNOT BE ASKED, before anybody tries to send to them", () => {
    /* Found at send time, this is a column missing from the comparison
       and nobody knowing why. */
    sheet(vendor({ contacts: [{ id: "c1", name: "A Person", phone: "+91 90000 00000" }] }));
    expect(screen.getByText("Cannot be asked yet")).toBeTruthy();
    expect(screen.getByText(/cannot be sent a requirement/)).toBeTruthy();
  });

  it("names who a requirement would go to, when it can", () => {
    sheet(vendor());
    expect(screen.getByText(/Requirements go to a@example.test/)).toBeTruthy();
  });

  it("WILL NOT SAVE A SUPPLIER WITH NO NAME, and says why rather than just greying out", () => {
    /* A disabled button with no reason beside it reads as the sheet
       being broken. */
    const onSave = sheet(vendor({ name: "" }));
    expect(screen.getByText("A supplier needs a name.")).toBeTruthy();
    const save = screen.getByRole("button", { name: /^Save$/ });
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("CHECKS A GSTIN BUT STILL SAVES, because the number arrives later", () => {
    const onSave = sheet(vendor({ gstin: "07AAACT0000A1Z9" }));
    expect(screen.getByText(/check digit does not match/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(onSave).toHaveBeenCalled();
  });

  it("splits what they supply into separate brands", () => {
    const onSave = sheet(vendor());
    fireEvent.change(screen.getByDisplayValue("Microsoft"), { target: { value: " HP , Cisco ,, " } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(onSave.mock.calls[0]![0].brands).toEqual(["HP", "Cisco"]);
  });

  it("trims the name, because a trailing space is a second supplier", () => {
    const onSave = sheet(vendor({ name: "  Ingram Micro  " }));
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(onSave.mock.calls[0]![0].name).toBe("Ingram Micro");
  });
});
