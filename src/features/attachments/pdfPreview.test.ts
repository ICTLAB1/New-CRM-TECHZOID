import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * THE PDF PREVIEW MUST NOT BE SANDBOXED.
 *
 * Reported with a screenshot: an attached 417 KB PDF opened to a grey
 * panel reading "This page has been blocked by Chrome". From the outside
 * that looks like the upload failed, which it had not — the file was
 * listed, the right size, with the right name.
 *
 * Chrome's PDF viewer is a privileged page and Chrome will not run it
 * inside a sandboxed frame. This was measured rather than assumed: the
 * same PDF was loaded three ways in Chromium, and both sandbox="" and
 * sandbox="allow-scripts allow-same-origin" gave the blocked panel, while
 * no attribute at all rendered the page. Loosening does not help.
 *
 * The test exists because the attribute is exactly what a careful person
 * adds while hardening the app, and the damage does not show up until
 * somebody opens a PDF in Chrome. The comment in the file explains why
 * the origin boundary, not the sandbox, is what protects this frame.
 */

const panel = readFileSync(
  new URL("./AttachmentsPanel.tsx", import.meta.url), "utf8",
);

/* The rule is about the markup, so prose explaining the rule must not
   satisfy or trip it. */
const code = panel.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the preview frame", () => {
  it("carries no sandbox attribute", () => {
    expect(code).toContain("<iframe");
    expect(code).not.toMatch(/sandbox/);
  });

  it("still renders the file in a frame rather than only linking it", () => {
    expect(code).toMatch(/<iframe[\s\S]{0,200}src=\{url\}/);
  });

  /* The signed URL carries its own authorisation in the query string, so
     it must not travel to anywhere the frame links on to. */
  it("does not leak the signed link as a referrer", () => {
    expect(code).toMatch(/referrerPolicy="no-referrer"/);
  });

  /* Images were never affected — they are not a privileged viewer — and
     the escape hatch for a long read stays. */
  it("keeps the new-tab escape hatch", () => {
    expect(code).toContain("Open in a new tab");
    expect(code).toContain("noopener,noreferrer");
  });
});
