import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * The browser prints a label above each column picker; the server names
 * the same field when it asks for one it could not find. Those are two
 * copies of one list, and a label corrected in one place and not the
 * other puts a different name on the same box depending on which part of
 * the CRM is speaking. Compared here rather than shared, because the two
 * sides of this app do not import each other.
 */
const labels = (path: string, start: string) => {
  const src = readFileSync(path, "utf8");
  const from = src.indexOf(start);
  const body = src.slice(from, src.indexOf("};", from));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/^\s{2}([a-zA-Z]+):\s*"([^"]+)",/gm)) {
    if (m[1] && m[2]) out[m[1]] = m[2];
  }
  return out;
};

describe("the names on the column pickers", () => {
  it("are the same in the browser and on the server", () => {
    const ui = labels("src/features/priceBook/UploadDialog.tsx", "const FIELD_LABELS: Record<string, string> = {");
    const server = labels("netlify/functions/price-list-upload.mjs", "const FIELD_LABELS = {");
    expect(Object.keys(ui).length).toBeGreaterThan(5);
    expect(server).toEqual(ui);
  });
});
