// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ToastProvider } from "../../components/Toast";
import { TenantPanel } from "./TenantPanel";

/**
 * REPORTED: "while typing 1 letter, then again i have to click to write
 * more."
 *
 * The box loses focus after every keystroke, so a tenant ID has to be
 * typed thirty-six times with a click between each one. It is the kind of
 * fault that makes a screen unusable while every unit test on it passes,
 * because nothing about the VALUE is wrong — it is the DOM node being
 * thrown away and rebuilt under the cursor.
 *
 * So the assertion is about the cursor, not the value: type, and check
 * that the same element still has focus afterwards.
 */

vi.mock("../../data/tenants", () => ({
  tenantsAvailable: () => true,
  listTenants: vi.fn(async () => []),
  listSubmissions: vi.fn(async () => []),
  saveTenant: vi.fn(async () => ({})),
  markHandedOver: vi.fn(async () => {}),
  markApplied: vi.fn(async () => {}),
  deleteTenant: vi.fn(async () => {}),
  revealPassword: vi.fn(async () => ({ ok: true, password: null })),
  clearPassword: vi.fn(async () => ({ ok: true })),
  storePassword: vi.fn(async () => ({ ok: true })),
  previewWelcome: vi.fn(async () => ({})),
  sendWelcome: vi.fn(async () => ({ ok: true, to: [], subject: "" })),
}));
vi.mock("../../data/portalLinks", () => ({
  issuePortalLink: vi.fn(async () => ({ row: {}, url: "https://example.test/f/x" })),
}));

const mount = () => render(
  <ToastProvider>
    <TenantPanel
      customerId="c1"
      customerName="Acme Industries Pvt Ltd"
      saved
      currentUserId="u1"
    />
  </ToastProvider>,
);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

const openDialog = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /record a tenant/i }));
  return screen.findByLabelText(/directory \(tenant\) id/i);
};

describe("typing into the tenant dialog", () => {
  it("keeps the cursor in the box across many keystrokes", async () => {
    mount();
    const box = await openDialog() as HTMLInputElement;
    box.focus();
    expect(document.activeElement).toBe(box);

    /* One letter at a time, exactly as a person types — a single
       fireEvent.change with the whole string would pass even with the
       bug, because it never gives React a chance to remount between
       characters. */
    const guid = "a402093e-8302-40e7-ad2b-c9970d0266d0";
    let typed = "";
    for (const ch of guid) {
      typed += ch;
      fireEvent.change(document.activeElement as HTMLElement, { target: { value: typed } });
      await waitFor(() => {
        expect(
          (document.activeElement as HTMLInputElement)?.getAttribute("aria-label")
          ?? (document.activeElement as HTMLElement)?.id,
        ).toBe(box.id || box.getAttribute("aria-label"));
      });
    }

    expect((screen.getByLabelText(/directory \(tenant\) id/i) as HTMLInputElement).value)
      .toBe(guid);
  });

  it("keeps the cursor in each of the other boxes too", async () => {
    mount();
    await openDialog();

    for (const label of [/tenant domain/i, /administrator sign-in name/i, /against order/i, /notes/i]) {
      const box = screen.getByLabelText(label) as HTMLInputElement;
      box.focus();
      for (const ch of ["a", "b", "c"]) {
        const value = (document.activeElement as HTMLInputElement).value + ch;
        fireEvent.change(document.activeElement as HTMLElement, { target: { value } });
        await waitFor(() => expect(document.activeElement).toBe(box));
      }
      expect(box.value).toBe("abc");
    }
  });
});
