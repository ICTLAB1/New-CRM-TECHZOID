// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";

import { PublicLeadForm } from "./PublicLeadForm";

/**
 * The first page a customer ever sees of this company.
 *
 * REPORTED, with a screenshot: "make this more impressive and
 * professional." These hold the three things that answer it — it says who
 * is asking and why before asking for anything, the fields are numbered
 * steps rather than one wall, and the salesperson's name does not shout.
 */

const BRANDING = {
  valid: true,
  repName: "ABHINAV",
  company: {
    name: "TechZoid Technologies Private Limited",
    logo: null,
    tagline: "Connect, Communicate & Collaborate",
    website: "www.techzoidtechnologies.com",
  },
  customFields: [],
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true,
    json: async () => BRANDING,
  })) as unknown as typeof fetch);
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = async () => {
  render(<PublicLeadForm refId="K7QM2P" />);
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
};

describe("the public registration form", () => {
  it("says who is asking and why before it asks for anything", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent)
      .toMatch(/get your quotation right first time/i);
    expect(screen.getByText(/needs a few details to price this properly/i)).toBeTruthy();
  });

  it("does not shout the salesperson's name at a stranger", async () => {
    await open();
    /* The profile holds "ABHINAV", because that is how he typed it. */
    expect(screen.getByText(/Abhinav needs a few details/)).toBeTruthy();
    expect(screen.queryByText(/ABHINAV needs/)).toBeNull();
  });

  it("is four numbered steps, not one wall of fields", async () => {
    await open();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["About you", "Where to bill you", "Tax details", "What you need"]);
  });

  it("marks the fields that have to be filled in", async () => {
    await open();
    /* The Send button is disabled until these are there, so they are
       marked rather than left to be discovered. */
    for (const label of ["Company or organisation", "Your name", "Email", "Phone", "Billing address"]) {
      const field = screen.getByText(label).closest("label");
      expect(within(field as HTMLElement).getByTitle("Required"), label).toBeTruthy();
    }
  });

  it("says where the details are going, beside the button that sends them", async () => {
    await open();
    expect(screen.getByText(/Goes straight to Abhinav/)).toBeTruthy();
  });

  it("promises nothing about the company that the company did not publish", async () => {
    await open();
    /* The footer carries the name and the website the workspace set, and
       nothing else: no registration, no address, no partner badge. */
    const foot = document.querySelector(".public-foot");
    expect(foot?.textContent).toBe("TechZoid Technologies Private Limited · www.techzoidtechnologies.com");
  });

  it("still opens when the workspace has set no branding at all", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, json: async () => ({ valid: true }),
    })) as unknown as typeof fetch);
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent)
      .toMatch(/get your quotation right first time/i);
    /* No salesperson to name, so it speaks for the company instead of
       printing an empty space where a name should be. */
    expect(screen.getByText(/^We need a few details/)).toBeTruthy();
  });
});
