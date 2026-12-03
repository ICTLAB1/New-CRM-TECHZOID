// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";

/**
 * Choosing which mailbox a company-profile mailshot goes out from, and
 * where replies land.
 *
 * WHO MAY SEND FROM WHAT IS NOT DECIDED HERE. The server decides, with the
 * same rule that builds this list — may_send_from in supabase/073, proved
 * against real PostgreSQL in its own file, and enforced on the endpoint in
 * profileSendEndpoint.test.mjs. A picker is a convenience; hiding a mailbox
 * somebody could not use anyway is manners, not security.
 *
 * What these tests are for is the half the server cannot do: saying on the
 * screen, before thirty mails go out, which address the customer will see
 * and which one a reply will reach.
 *
 * All addresses here are invented.
 */

let accounts: { id: string; email: string; displayName: string; isDefault: boolean }[] = [];

vi.mock("../../data/companyProfile", () => ({
  MAX_PROFILE_BYTES: 5_000_000,
  ProfileError: class extends Error {},
  loadProfileFile: async () => null,
  loadProfileInfo: async () => null,
  loadRecentSends: async () => [],
  saveProfile: async () => {},
}));
vi.mock("../../data/outreach", () => ({
  suppressedAddresses: async () => new Set(),
  mySendingAccounts: async () => accounts,
}));
vi.mock("../../data/session", () => ({ setMyDetails: async () => {} }));

const { ProfileMailerScreen } = await import("./ProfileMailerScreen");

const SHARED = { id: "mb-1", email: "sales@techzoid.example", displayName: "Sales", isDefault: false };

afterEach(() => { cleanup(); accounts = []; });

const mount = () => render(
  <ToastProvider>
    <ProfileMailerScreen
      api={{} as never}
      customers={[]}
      settings={{ company: { name: "TechZoid Technologies Private Limited" } }}
      user={{ id: "u1", name: "Abhinav Jain", email: "a@b.c", role: "Admin" }}
      companyId="co"
      canManageProfile
    />
  </ToastProvider>,
);

const selects = () => Array.from(document.querySelectorAll("select")) as HTMLSelectElement[];
const sendFrom = () => selects().find((s) => [...s.options].some((o) => o.textContent === "My own mailbox"));
const repliesTo = () => selects().find((s) => [...s.options].some((o) => o.textContent?.includes("the person sending")));

describe("when there is only your own mailbox", () => {
  it("DOES NOT ASK A QUESTION WITH ONE ANSWER", async () => {
    /* Most people have one mailbox. A select with a single option spends
       the reader's attention and tells them nothing. */
    mount();
    await waitFor(() => expect(repliesTo()).toBeTruthy());
    expect(sendFrom()).toBeUndefined();
  });

  it("still says where a reply will land", async () => {
    mount();
    await waitFor(() => expect(repliesTo()).toBeTruthy());
    expect(screen.getByText(/A reply reaches you/)).toBeTruthy();
  });

  it("DOES NOT OFFER A SHARED MAILBOX AS A REPLY ADDRESS when none was chosen", async () => {
    /* "Replies go to the mailbox" means nothing when sending from your
       own, and an option that silently does nothing is worse than absent. */
    mount();
    await waitFor(() => expect(repliesTo()).toBeTruthy());
    const labels = [...repliesTo()!.options].map((o) => o.textContent);
    expect(labels.some((l) => l?.includes("@"))).toBe(false);
  });
});

describe("when a shared mailbox is available", () => {
  it("OFFERS IT, AND DEFAULTS TO YOUR OWN", async () => {
    /* The default is the old behaviour: a copy in your Sent Items and your
       name on it. Changing where company mail appears to come from should
       be a decision, not what happens if you do not look. */
    accounts = [SHARED];
    mount();
    await waitFor(() => expect(sendFrom()).toBeTruthy());
    expect(sendFrom()!.value).toBe("");
    expect([...sendFrom()!.options].map((o) => o.textContent))
      .toEqual(["My own mailbox", "sales@techzoid.example"]);
  });

  it("SAYS WHICH ADDRESS THE CUSTOMER WILL SEE, and whose Sent Items it lands in", async () => {
    /* The thing somebody wants to know before thirty mails go out. */
    accounts = [SHARED];
    mount();
    await waitFor(() => expect(sendFrom()).toBeTruthy());
    expect(screen.getByText(/customer sees your own address/)).toBeTruthy();

    fireEvent.change(sendFrom()!, { target: { value: "mb-1" } });
    expect(screen.getByText(/customer sees sales@techzoid.example/)).toBeTruthy();
    expect(screen.getByText(/not yours/)).toBeTruthy();
  });

  it("ONLY THEN OFFERS THE MAILBOX AS A REPLY ADDRESS", async () => {
    accounts = [SHARED];
    mount();
    await waitFor(() => expect(sendFrom()).toBeTruthy());
    expect([...repliesTo()!.options].map((o) => o.textContent))
      .not.toContain("sales@techzoid.example");

    fireEvent.change(sendFrom()!, { target: { value: "mb-1" } });
    expect([...repliesTo()!.options].map((o) => o.textContent))
      .toContain("sales@techzoid.example");
  });

  it("FALLS BACK WHEN THE MAILBOX IS DESELECTED, rather than sending a choice that means nothing", async () => {
    /* Pick the mailbox, choose it for replies, then go back to your own
       mailbox: "reply to the shared mailbox" no longer has a referent, and
       the screen must not keep claiming it. */
    accounts = [SHARED];
    mount();
    await waitFor(() => expect(sendFrom()).toBeTruthy());
    fireEvent.change(sendFrom()!, { target: { value: "mb-1" } });
    fireEvent.change(repliesTo()!, { target: { value: "mailbox" } });
    expect(screen.getByText(/A reply reaches sales@techzoid.example/)).toBeTruthy();

    fireEvent.change(sendFrom()!, { target: { value: "" } });
    expect(repliesTo()!.value).toBe("me");
    expect(screen.getByText(/A reply reaches you/)).toBeTruthy();
  });

  it("lets replies go to the company address instead", async () => {
    accounts = [SHARED];
    mount();
    await waitFor(() => expect(repliesTo()).toBeTruthy());
    fireEvent.change(repliesTo()!, { target: { value: "company" } });
    expect(screen.getByText(/company's own address/)).toBeTruthy();
  });
});
