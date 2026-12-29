// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UaeArmPanel } from "./UaeArmPanel";
import { ToastProvider } from "../../components/Toast";

/**
 * The screen that fills in what the certificates do not give: the UAE
 * company's own email address and website, and whether it is registered
 * for VAT.
 *
 * The VAT switch is the one with consequences. A Corporate Tax
 * registration is not a VAT registration, and charging 5% without one is
 * collecting a tax there is no authority to collect.
 */

const mount = (settings: Record<string, unknown> = {}, onChange = vi.fn()) => {
  render(
    <ToastProvider>
      <UaeArmPanel settings={settings} canEdit onChange={onChange} />
    </ToastProvider>,
  );
  return onChange;
};

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const box = (label: string) => screen.getByLabelText(new RegExp(label, "i")) as HTMLInputElement;

describe("what the screen opens with", () => {
  /* Shown as VALUES, not as grey placeholder text. A placeholder that
     reads like a saved setting is a lie the screen tells — exactly the
     mistake shipped on the email disclaimer and then undone. */
  it("shows the certified details as real values", () => {
    mount();
    expect(box("Legal name").value).toBe("TECHZOID TECHNOLOGIES - F.Z.E");
    expect(box("Phone").value).toContain("+971");
    expect(box("Licence").value).toContain("42287");
  });

  it("leaves the email and website empty, because no paper gives them", () => {
    mount();
    expect(box("Email").value).toBe("");
    expect(box("Website").value).toBe("");
  });

  it("starts with VAT off", () => {
    mount();
    expect((screen.getByLabelText(/registered for VAT/i) as HTMLInputElement).checked).toBe(false);
  });

  /* Said on the screen rather than discovered on an invoice showing the
     Delhi HDFC account. */
  it("says where the bank details come from instead", () => {
    mount();
    expect(screen.getByText(/Bank details/i).parentElement?.textContent)
      .toMatch(/account whose currency matches/i);
  });
});

describe("saving", () => {
  it("writes the email and website a UAE customer should reply to", () => {
    const onChange = mount();
    fireEvent.change(box("Email"), { target: { value: "accounts@techzoid.ae" } });
    fireEvent.change(box("Website"), { target: { value: "www.techzoid.ae" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    const saved = (onChange.mock.calls[0]?.[0] as any)?.uaeArm;
    expect(saved.email).toBe("accounts@techzoid.ae");
    expect(saved.website).toBe("www.techzoid.ae");
  });

  it("keeps charging nothing while VAT is off", () => {
    const onChange = mount();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect((onChange.mock.calls[0]?.[0] as any).uaeArm.tax).toEqual({ kind: "none", label: "", rate: 0 });
  });

  /* ── THE ONE THAT MATTERS ──────────────────────────────────────────
     A tax invoice must show the number the tax is charged under. VAT
     switched on with no TRN is the combination that cannot be defended
     to a customer or to the FTA, so it is refused rather than warned
     about. */
  it("refuses to charge VAT with no registration number", () => {
    const onChange = mount();
    fireEvent.click(screen.getByLabelText(/registered for VAT/i));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("saves VAT once the number is there", () => {
    const onChange = mount();
    fireEvent.click(screen.getByLabelText(/registered for VAT/i));
    fireEvent.change(box("VAT registration number"), { target: { value: "100123456700003" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    const saved = (onChange.mock.calls[0]?.[0] as any).uaeArm;
    expect(saved.tax).toEqual({ kind: "vat", label: "VAT", rate: 5 });
    expect(saved.registration[0]).toBe("TRN 100123456700003");
  });

  /* The corporate tax number is not the VAT number, and nothing on this
     screen should make it easy to use as one. */
  it("never carries the corporate tax number anywhere", () => {
    const onChange = mount();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(JSON.stringify(onChange.mock.calls[0]?.[0])).not.toContain("105122230300001");
  });
});

describe("coming back to it later", () => {
  it("reopens on what was saved, not on the certificate values", () => {
    mount({ uaeArm: { email: "uae@techzoid.ae", legalName: "TECHZOID TECHNOLOGIES - F.Z.E" } });
    expect(box("Email").value).toBe("uae@techzoid.ae");
  });

  it("still shows the certified details for the fields nobody changed", () => {
    mount({ uaeArm: { email: "uae@techzoid.ae" } });
    expect(box("Licence").value).toContain("42287");
  });
});
