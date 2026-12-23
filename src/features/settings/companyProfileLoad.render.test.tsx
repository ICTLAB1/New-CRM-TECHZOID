// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { SettingsScreen } from "./SettingsScreen";
import { ToastProvider } from "../../components/Toast";

/**
 * The company profile showing what is actually stored.
 *
 * REPORTED as "why this is not filled?", looking at a GSTIN, PAN,
 * phone and email that were all blank, with "Not saved yet." under a
 * Save button nobody had pressed.
 *
 * The settings arrive from the server after this screen can be on
 * shown, and the workspace reloads them in the background. The draft
 * was snapshotted once at mount and never followed, so the form could
 * sit there showing nothing while the settings underneath were full —
 * and Save would then write the blanks over them.
 *
 * Every registration number below is invented.
 */

afterEach(cleanup);

const settings = (over: Record<string, unknown> = {}) => ({
  company: { name: "TechZoid Technologies", gstin: "07AAGCT0000R1Z0", pan: "AAGCT0000R" },
  signatoryName: "A Person",
  signatoryDesignation: "Managing Director",
  ...over,
});

const show = (s: Record<string, unknown>, onChange = vi.fn()) =>
  render(
    <ToastProvider>
      <SettingsScreen
        settings={s}
        canEdit
        workspaceForBackup={{} as never}
        onRestore={vi.fn()}
        onChange={onChange}
        currentUser={{ id: "u1", name: "A Person", role: "Admin" } as never}
      />
    </ToastProvider>,
  );

const gstin = () => screen.getByLabelText(/^GSTIN$/i) as HTMLInputElement;

describe("the company profile, when the settings arrive late", () => {
  it("SHOWS WHAT ARRIVES AFTER THE SCREEN IS ALREADY OPEN", () => {
    /* The reported failure: opened before the settings landed, and
       the form never caught up. */
    const { rerender } = show({ company: {} });
    expect(gstin().value).toBe("");

    rerender(
      <ToastProvider>
        <SettingsScreen settings={settings()} canEdit workspaceForBackup={{} as never} onRestore={vi.fn()} onChange={vi.fn()}
          currentUser={{ id: "u1", name: "A Person", role: "Admin" } as never} />
      </ToastProvider>,
    );
    expect(gstin().value).toBe("07AAGCT0000R1Z0");
  });

  it("DOES NOT CLAIM UNSAVED CHANGES NOBODY MADE", () => {
    /* "Not saved yet." under a Save button nobody pressed is how
       somebody is invited to save blanks over their own GSTIN. */
    const { rerender } = show({ company: {} });
    rerender(
      <ToastProvider>
        <SettingsScreen settings={settings()} canEdit workspaceForBackup={{} as never} onRestore={vi.fn()} onChange={vi.fn()}
          currentUser={{ id: "u1", name: "A Person", role: "Admin" } as never} />
      </ToastProvider>,
    );
    expect(screen.queryByText(/Not saved yet/i)).toBe(null);
  });

  it("KEEPS WHAT SOMEBODY IS IN THE MIDDLE OF TYPING", () => {
    /* The other half of the rule. Losing somebody's half-typed entry
       to a background refresh would be the worse bug, because they
       would watch it happen. */
    const { rerender } = show(settings());
    fireEvent.change(gstin(), { target: { value: "29MINE0000X1Z5" } });
    rerender(
      <ToastProvider>
        <SettingsScreen settings={settings({ company: { name: "X", gstin: "07LATER0000R1Z0" } })}
          canEdit workspaceForBackup={{} as never} onRestore={vi.fn()} onChange={vi.fn()} currentUser={{ id: "u1", name: "A Person", role: "Admin" } as never} />
      </ToastProvider>,
    );
    expect(gstin().value).toBe("29MINE0000X1Z5");
    expect(screen.getAllByText(/Not saved yet/i).length).toBeGreaterThan(0);
  });
});
