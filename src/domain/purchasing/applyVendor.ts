import type { SalesDocument } from "../documents/create";
import type { Vendor } from "./vendor";

/**
 * Put a vendor from the master onto a purchase order.
 *
 * ── WHY THE SUPPLIER BOX WAS EMPTY ───────────────────────────────────
 *
 * REPORTED: "why supplier list not coming here" — typing "Mir" into the
 * Supplier box on a purchase order offered nothing.
 *
 * Nothing was wrong with the vendor master. The document editor simply
 * never had it: no vendors prop, no listVendors call, and the Supplier
 * box was a plain text input. There was no list to come. So every
 * purchase order had its supplier's name, GSTIN, address and state typed
 * out again, from a record the CRM already held — and the state is the
 * field that decides CGST+SGST versus IGST on what they charge you.
 *
 * ── THE NAME IS WHAT A DOCUMENT CARRIES ──────────────────────────────
 *
 * A purchase order stores `vendorName`, not a vendor id, and that is
 * deliberate: the document is a record of what was ordered and from
 * whom, and it must still read correctly after the vendor is renamed in
 * the master or retired from it. So this copies the details across
 * rather than pointing at them, exactly as applyCustomer does for the
 * selling side.
 *
 * ── WHAT IT WILL NOT DO ──────────────────────────────────────────────
 *
 * It never blanks a field the vendor has nothing for. Half the master is
 * filled in over time — a vendor added in a hurry has a name and little
 * else — and picking one to fill in the GSTIN must not wipe the address
 * somebody typed by hand five minutes earlier.
 */

/** The first contact marked for quotes, else the first one at all. */
function bestContact(vendor: Vendor) {
  const contacts = vendor.contacts ?? [];
  return contacts.find((c) => c.forQuotes) ?? contacts[0] ?? null;
}

export function applyVendor<T extends SalesDocument>(doc: T, vendor: Vendor | null): T {
  /* Clearing the choice leaves the typed details alone. Somebody
     un-picking a vendor is choosing to type one, not asking for the
     half-filled form they were looking at to be emptied. */
  if (!vendor) return doc;

  const contact = bestContact(vendor);
  const next: T = { ...doc };

  next.vendorName = vendor.name || next.vendorName || "";

  /* `|| keep` throughout: a vendor with no GSTIN on file must not erase
     one that was typed. */
  next.vendorGstin = vendor.gstin || next.vendorGstin || "";
  next.vendorAddress = fullAddress(vendor) || next.vendorAddress || "";
  next.vendorState = vendor.state || next.vendorState || "";
  next.vendorCountry = vendor.country || next.vendorCountry || "India";

  if (contact) {
    next.vendorContact = contact.name || next.vendorContact || "";
    next.vendorEmail = contact.email || next.vendorEmail || "";
    next.vendorPhone = contact.phone || next.vendorPhone || "";
  }

  return next;
}

/** The address as it should print: street, city, pincode on one block. */
export function fullAddress(vendor: Vendor): string {
  const tail = [vendor.city, vendor.pincode].filter(Boolean).join(" ").trim();
  return [vendor.address, tail].filter(Boolean).join("\n").trim();
}

/**
 * Which vendor a document is already against, by name.
 *
 * The document carries no id, so the picker has to find its own
 * selection again. Compared loosely because a name typed before the
 * master existed may differ in case, spacing or a trailing full stop
 * from the one on file.
 */
export function vendorMatching(
  vendors: readonly Vendor[], name: string | undefined,
): Vendor | null {
  const wanted = loose(name);
  if (!wanted) return null;
  return vendors.find((v) => loose(v.name) === wanted) ?? null;
}

const loose = (v: string | undefined) =>
  String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
