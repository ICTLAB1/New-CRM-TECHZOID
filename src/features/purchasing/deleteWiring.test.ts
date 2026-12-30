import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Deleting a vendor invoice, for an Admin and nobody else.
 *
 * ASKED FOR: "No delete options anywhere either", then "admin only can
 * delete".
 *
 * The screen is not mounted in tests, so this reads the source and the
 * migration. What is in question is whether the button is gated by the
 * same rule the database enforces — two answers to "who may delete"
 * drifting apart is the fault this whole change exists to fix.
 */
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const screen = strip(readFileSync(
  new URL("./PurchaseInvoicesScreen.tsx", import.meta.url), "utf8",
));
const data = readFileSync(
  new URL("../../data/purchaseBills.ts", import.meta.url), "utf8",
);
const sql = readFileSync(
  new URL("../../../supabase/085_admin_only_deletes.sql", import.meta.url), "utf8",
);

describe("the delete reaches the database", () => {
  it("there is a delete call at all, which there was not before", () => {
    expect(data).toMatch(/export async function deletePurchaseBill/);
    expect(data).toMatch(/\.from\("purchase_bills"\)\.delete\(\)/);
  });

  it("deletes the one row by id", () => {
    expect(data).toMatch(/\.delete\(\)\.eq\("id", bill\.id\)/);
  });

  /* Scoped to the delete itself. The same line appears in the list
     call, so a file-wide match passed even with this one swallowed. */
  it("raises the error rather than reporting a refusal as success", () => {
    const body = data.slice(data.indexOf("export async function deletePurchaseBill"));
    const fn = body.slice(0, body.indexOf("\n}") + 2);
    expect(fn).toMatch(/if \(error\) throw new Error\(error\.message\)/);
  });
});

describe("the button is gated by the shared rule", () => {
  it("uses mayDelete, not its own role check", () => {
    expect(screen).toMatch(/mayDelete\(currentUser\)/);
    /* A second definition is how the four in the schema happened. */
    expect(screen).not.toMatch(/role\s*===\s*["']Admin["']/);
  });

  it("hides the button rather than offering one that refuses", () => {
    expect(screen).toMatch(/mayDelete\(currentUser\) \? \(/);
  });

  it("asks before deleting, naming the invoice", () => {
    expect(screen).toMatch(/<Confirm/);
    expect(screen).toMatch(/deleting\?\.invoiceNo/);
  });

  /* A delete the database refused must not appear to have worked. */
  it("re-reads the list afterwards instead of splicing the row out", () => {
    expect(screen).toMatch(/await deletePurchaseBill\(bill\);[\s\S]{0,200}setReloads/);
  });

  it("still offers cancel, which is the ordinary route", () => {
    expect(screen).toMatch(/cancelPurchaseBill/);
  });
});

describe("the migration narrows delete to an Admin", () => {
  it("uses is_admin_in, which is role = 'Admin' alone", () => {
    expect(sql).toMatch(/public\.is_admin_in\(company_id\)/);
  });

  /* is_privileged_in() means Admin OR Manager. That is the hole. */
  it("leaves no delete policy on is_privileged_in", () => {
    const deletes = sql.match(/for delete[\s\S]*?using \([^;]*\)/g) ?? [];
    expect(deletes.length).toBeGreaterThan(0);
    for (const policy of deletes) expect(policy).not.toMatch(/is_privileged_in/);
  });

  it("covers the vendor invoices this was reported on", () => {
    expect(sql).toMatch(/'purchase_bills'/);
  });

  it("covers the selling side too, not only purchasing", () => {
    for (const t of ["'customers'", "'invoices'", "'quotes'", "'payment_bills'"]) {
      expect(sql).toContain(t);
    }
  });

  /* Correcting your own slip must not need an Admin, and your own
     mailbox is not a company record. Both are deliberate omissions. */
  it("leaves attachments and mailboxes alone", () => {
    expect(sql).not.toMatch(/'attachments'/);
    expect(sql).not.toMatch(/'ms_mail_accounts'/);
  });

  it("can be run twice, as every deploy runs it again", () => {
    const creates = (sql.match(/create policy/g) ?? []).length;
    const drops = (sql.match(/drop policy if exists/g) ?? []).length;
    expect(drops).toBeGreaterThanOrEqual(creates);
  });

  it("skips a table that does not exist rather than failing the deploy", () => {
    expect(sql).toMatch(/to_regclass/);
  });
});

describe("what we pay is closed to Admins only", () => {
  /* Decided earlier and not carried through: 058 put catalog_costs on
     is_privileged_in, so a Manager could read the margin on every deal. */
  it("puts the cost table's select on is_admin_in", () => {
    expect(sql).toMatch(/catalog_costs_select[\s\S]{0,160}is_admin_in/);
  });

  it("closes every command, not only delete", () => {
    for (const c of ["select", "insert", "update", "delete"]) {
      expect(sql).toMatch(new RegExp(`catalog_costs_${c}`));
    }
  });
});
