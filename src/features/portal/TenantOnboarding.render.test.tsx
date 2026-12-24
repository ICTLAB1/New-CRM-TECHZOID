// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TenantOnboarding } from "./TenantOnboarding";
import { groupsFor } from "../../domain/onboarding/tenantFields";

/**
 * The form a customer meets with no sign-in and no CRM around it.
 *
 * The thing worth holding still is not the layout: it is that the form
 * SAYS WHY. A stranger is being asked for a tax registration number and a
 * director's name by a link in an email, and a form that explains none of
 * it gets abandoned or guessed at — which is worse, because a wrong GSTIN
 * is not a blank field, it is a tax invoice somebody has to unwind.
 */

const TOKEN = "a".repeat(43);

const KNOWN = {
  valid: true,
  known: {
    companyName: "Acme Industries Pvt Ltd", firstName: "Rajesh", lastName: "Kumar",
    businessEmail: "rajesh@acme.in", gstin: "07AAPFU0939F1ZX",
    address1: "12 Industrial Area", city: "New Delhi", state: "Delhi",
    country: "India", pincode: "110034", contactPhone: "+91 98100 12345",
  },
  company: { name: "TechZoid Technologies Private Limited", email: "sales@ttpldelhi.com" },
  answeredAt: null,
};

let posted: Array<Record<string, unknown>> = [];

const mockFetch = (get: unknown = KNOWN) => vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === "POST") {
    posted.push(JSON.parse(String(init.body)));
    return { ok: true, json: async () => ({ ok: true }) } as unknown as Response;
  }
  void url;
  return { ok: true, json: async () => get } as unknown as Response;
});

beforeEach(() => {
  posted = [];
  window.history.replaceState({}, "", `/f/${TOKEN}`);
  vi.stubGlobal("fetch", mockFetch());
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const chooseNew = async () => {
  const button = await screen.findByRole("button", { name: /please create one for us/i });
  fireEvent.click(button);
};

describe("the onboarding form", () => {
  it("asks first whether they already have a tenant", async () => {
    render(<TenantOnboarding />);
    expect(await screen.findByText(/does your company already use Microsoft 365/i)).toBeTruthy();
    /* Creating a second tenant by mistake puts their licences on the wrong
       one, which is expensive to undo — so the page says so. */
    expect(screen.getByText(/licences bought against the wrong tenant/i)).toBeTruthy();
  });

  it("shows the reason for every group it asks about", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    const whys = document.querySelectorAll(".onboarding-why");
    /* COUNTED FROM THE DEFINITION, not written here. The point of this
       test is "every group explains itself", and a hard-coded 3 tests
       how many groups there were the day it was written -- it failed
       when a fourth was added, which is noise, and would have passed
       silently had a group been added with no reason at all. */
    expect(whys).toHaveLength(groupsFor(false).length);
    for (const el of whys) expect((el.textContent ?? "").length).toBeGreaterThan(80);
  });

  it("explains the domain name before asking for three of them", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    expect(screen.getByText(/CANNOT BE RENAMED OR REMOVED/)).toBeTruthy();
    expect(screen.getByText(/first-come-first-served/i)).toBeTruthy();
    expect(screen.getByText(/we will use your second the same day/i)).toBeTruthy();
  });

  it("fills in what we already know, so they correct rather than retype", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    expect(screen.getByDisplayValue("Acme Industries Pvt Ltd")).toBeTruthy();
    expect(screen.getByDisplayValue("07AAPFU0939F1ZX")).toBeTruthy();
    expect(screen.getByDisplayValue("rajesh@acme.in")).toBeTruthy();
  });

  it("offers starting points for the domain, without choosing one", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    const suggest = screen.getByText(/starting points/i).parentElement!;
    const offers = within(suggest).getAllByRole("button");
    expect(offers.length).toBeGreaterThan(0);
    expect(offers[0]!.textContent).toContain(".onmicrosoft.com");
    /* Offered, not filled in: this name is permanent and ends up in every
       user's sign-in address. */
    expect((screen.getByLabelText(/first choice/i) as HTMLInputElement).value).toBe("");
  });

  it("lists what is still needed, and says each thing once", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    const items = () => [...document.querySelectorAll(".onboarding-missing li")]
      .map((li) => li.textContent ?? "");
    expect(items()).toContain("First choice");
    /* Not also "First choice: Please enter a name." — a blank field is one
       fault, not two, and a doubled list looks like more work than is left. */
    expect(items().filter((t) => t.startsWith("First choice"))).toHaveLength(1);
  });

  /* Somebody told to enter a name before ".onmicrosoft.com" pastes the
     whole thing, and then their two choices are the same name twice —
     which is no use at all, since the reason for asking twice is that the
     first may be taken. */
  it("sees through a pasted domain and says the two choices are the same", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    fireEvent.change(screen.getByLabelText(/first choice/i), { target: { value: "acme" } });
    fireEvent.change(screen.getByLabelText(/second choice/i), {
      target: { value: "acme.onmicrosoft.com" },
    });
    expect(await screen.findByText(/make the names different from each other/i)).toBeTruthy();
  });

  it("shows the address they will actually sign in at", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    fireEvent.change(screen.getByLabelText(/first choice/i), { target: { value: "  ACME  " } });
    /* The suggestion buttons carry the same text, so look in the line that
       is the preview rather than anywhere on the page. */
    const preview = await waitFor(() => {
      const el = document.querySelector(".onboarding-preview");
      if (!el) throw new Error("no preview yet");
      return el;
    });
    expect(preview.textContent).toContain("acme.onmicrosoft.com");
    expect(preview.textContent).toMatch(/you will sign in at/i);
  });

  it("sends the prefix, not whatever was pasted", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    for (const [label, value] of [
      [/mobile number/i, "9822222222"],
      [/first choice/i, "https://acme.onmicrosoft.com/"],
      [/second choice/i, "acmeindia"],
    ] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: /send these details/i }));

    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as { path: string; answers: Record<string, string> };
    expect(body.path).toBe("new");
    expect(body.answers.domain1).toBe("acme");
    expect(body.answers.domain2).toBe("acmeindia");
    expect(await screen.findByText(/that's everything we need/i)).toBeTruthy();
  });

  it("will not send while something required is missing", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    const send = screen.getByRole("button", { name: /send these details/i }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(send);
    expect(posted).toHaveLength(0);
  });

  /* Asking a company that has run Microsoft 365 for years to pick a new
     name is how they end up with two tenants. */
  it("asks a customer who has a tenant for that one instead", async () => {
    render(<TenantOnboarding />);
    fireEvent.click(await screen.findByRole("button", { name: /we already have one/i }));
    expect(screen.getByLabelText(/domain you sign in with/i)).toBeTruthy();
    expect(screen.queryByLabelText(/first choice/i)).toBeNull();
  });

  it("says so plainly when the link does not work, and blames nobody", async () => {
    vi.stubGlobal("fetch", mockFetch({ valid: false }));
    render(<TenantOnboarding />);
    expect(await screen.findByText(/this link isn't working/i)).toBeTruthy();
    expect(screen.getByText(/nothing you have done is wrong/i)).toBeTruthy();
  });

  it("tells somebody who already answered, rather than letting them retype it", async () => {
    vi.stubGlobal("fetch", mockFetch({ ...KNOWN, answeredAt: "2026-12-01T10:00:00Z" }));
    render(<TenantOnboarding />);
    expect(await screen.findByText(/already filled this in/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /fill it in again/i }));
    /* Back to the question that decides the rest of the form, not straight
       into one of the two answers. A customer correcting a mistake may be
       correcting THAT one — and being forced down the "create a new
       tenant" path is how they end up with a second tenant. */
    expect(screen.getByText(/does your company already use Microsoft 365/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /we already have one/i }));
    expect(screen.getByLabelText(/domain you sign in with/i)).toBeTruthy();
  });

  it("never asks a stranger to sign in", async () => {
    render(<TenantOnboarding />);
    await chooseNew();
    expect(screen.queryByText(/sign in/i)).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });
});
