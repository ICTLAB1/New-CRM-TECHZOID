import { useEffect, useMemo, useState } from "react";

import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Empty, Field, Input, Select } from "../../components/primitives";
import { Confirm } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { initialsOf, toneOf } from "../../domain/customers/avatar";
import {
  blankVendor, canBeAsked, quoteRecipients, vendorLabel, vendorNamesFound, type Vendor,
} from "../../domain/purchasing/vendor";
import {
  listVendors, reinstateVendor, retireVendor, saveVendor, vendorsAvailable,
} from "../../data/vendors";
import { VendorSheet } from "./VendorSheet";

/**
 * The supplier master.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * A vendor used to be free text: a name typed onto a purchase order and
 * a string inside a catalog price list. "Ingram", "Ingram Micro" and
 * "INGRAM MICRO INDIA" were three suppliers, so "what does Ingram
 * usually charge us" had no answer. Nothing can be compared across
 * requirements until a supplier is one record with one id.
 *
 * ── THE IMPORT IS THE POINT OF DAY ONE ───────────────────────────────
 *
 * An empty supplier list means the first requirement cannot be sent, and
 * nobody types forty distributors in by hand to find out whether the
 * feature is any good. The names already in the catalog's vendor prices
 * and on past purchase orders are offered as a starting list, folded by
 * name so three spellings become one record to tidy.
 *
 * ── RETIRED, NOT DELETED ─────────────────────────────────────────────
 *
 * Three years of purchase orders name a distributor. Retiring stops them
 * being offered and keeps the history readable. The database agrees: its
 * delete policy is privileged-only.
 */

const uid = (): string => `v-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;

type Show = "active" | "retired" | "all";

export interface VendorsScreenProps {
  companyId: string | null;
  currentUser: { id: string; name: string; role?: string };
  /** The catalog, for the names already sitting in its vendor prices. */
  products?: ReadonlyArray<{ vendorPrices?: ReadonlyArray<{ vendor?: string }> }>;
  /** Past purchase orders, for the names already on them. */
  purchaseOrders?: ReadonlyArray<{ vendorName?: string }>;
}

export function VendorsScreen({ companyId, currentUser, products = [], purchaseOrders = [] }: VendorsScreenProps) {
  const toast = useToast();
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [problem, setProblem] = useState("");
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("active");
  const [editing, setEditing] = useState<Vendor | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [retiring, setRetiring] = useState<Vendor | null>(null);
  const [importing, setImporting] = useState(false);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let live = true;
    setProblem("");
    void listVendors(companyId)
      .then((rows) => { if (live) setVendors(rows); })
      .catch((e: unknown) => {
        if (!live) return;
        setVendors([]);
        setProblem(e instanceof Error ? e.message : "The supplier list could not be read.");
      });
    return () => { live = false; };
  }, [companyId, reloads]);

  /* NAMES WE ALREADY HAVE that are not yet records. Folded by name in the
     domain, so "Ingram  Micro" and "Ingram Micro" count once. */
  const missing = useMemo(() => {
    if (!vendors) return [];
    const known = new Set(vendors.map((v) => vendorLabel(v).trim().toLowerCase()));
    return vendorNamesFound(products, purchaseOrders).filter((n) => !known.has(n.toLowerCase()));
  }, [vendors, products, purchaseOrders]);

  const shown = useMemo(() => {
    if (!vendors) return [];
    const q = query.trim().toLowerCase();
    return vendors.filter((v) => {
      const active = v.active !== false;
      if (show === "active" && !active) return false;
      if (show === "retired" && active) return false;
      if (!q) return true;
      return [vendorLabel(v), v.gstin, v.city, v.state, (v.brands ?? []).join(" "),
        ...(v.contacts ?? []).flatMap((c) => [c.name, c.email, c.phone])]
        .some((f) => String(f ?? "").toLowerCase().includes(q));
    });
  }, [vendors, query, show]);

  const save = async (next: Vendor) => {
    try {
      await saveVendor(next, companyId);
      toast(isNew ? `${vendorLabel(next)} added.` : "Supplier updated.", "good");
      setEditing(null);
      setReloads((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : "That did not save.", "bad");
    }
  };

  /* ONE RECORD PER NAME, NOTHING ELSE INVENTED. The import creates a
     supplier carrying the name and nothing more — no guessed GSTIN, no
     made-up contact. Somebody fills the rest in, and until they do the
     record still cannot be asked for a quote, which the list says. */
  const importNames = async () => {
    setImporting(true);
    let added = 0;
    try {
      for (const name of missing) {
        await saveVendor({ ...blankVendor(currentUser.id, uid()), name }, companyId);
        added += 1;
      }
      toast(`${added} supplier${added === 1 ? "" : "s"} added from what was already on file.`, "good");
      setReloads((n) => n + 1);
    } catch (e) {
      toast(
        added > 0
          ? `${added} added, then it stopped: ${e instanceof Error ? e.message : "unknown error"}`
          : (e instanceof Error ? e.message : "The import did not run."),
        "bad",
      );
      if (added > 0) setReloads((n) => n + 1);
    } finally {
      setImporting(false);
    }
  };

  const askable = shown.filter(canBeAsked).length;

  return (
    <main className="page">
      <PageHead
        title="Suppliers"
        sub="Who the company buys from. One record per supplier, so what they charge can be compared."
        actions={
          <>
            {missing.length > 0 ? (
              <Button tone="default" loading={importing} onClick={() => void importNames()}>
                Add {missing.length} found on file
              </Button>
            ) : null}
            <Button
              tone="primary"
              onClick={() => { setIsNew(true); setEditing(blankVendor(currentUser.id, uid())); }}
            >
              New supplier
            </Button>
          </>
        }
      />

      {!vendorsAvailable() ? (
        <Card>
          <p className="muted" style={{ margin: 0 }}>
            Suppliers need a deployed workspace — there is nowhere to keep them here. Everything
            below works; it just will not survive a reload.
          </p>
        </Card>
      ) : null}

      {problem ? (
        <Card>
          <p className="muted" style={{ margin: 0 }}>{problem}</p>
        </Card>
      ) : null}

      <Card
        title="Supplier list"
        actions={
          <span className="row-tight">
            {vendors && vendors.length > 0 ? (
              <Chip tone={askable === shown.length ? "good" : "warn"}>
                {askable} of {shown.length} can be asked
              </Chip>
            ) : null}
          </span>
        }
      >
        <div className="grid grid-2">
          <Field label="Search">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, GSTIN, city, brand, contact"
            />
          </Field>
          <Field label="Show">
            <Select value={show} onChange={(e) => setShow(e.target.value as Show)}>
              <option value="active">In use</option>
              <option value="retired">Retired</option>
              <option value="all">Everything</option>
            </Select>
          </Field>
        </div>

        {vendors === null ? (
          <p className="muted">Reading the supplier list…</p>
        ) : shown.length === 0 ? (
          <Empty
            title={vendors.length === 0 ? "No supplier yet" : "Nothing matches"}
            body={vendors.length === 0
              ? (missing.length > 0
                ? `Nobody has been added yet — but ${missing.length} name${missing.length === 1 ? " is" : "s are"} already on your purchase orders and price lists.`
                : "Add the distributors and resellers you buy from, so a requirement can be sent to them.")
              : `No supplier matches that.`}
            action={vendors.length === 0 && missing.length > 0
              ? <Button tone="primary" loading={importing} onClick={() => void importNames()}>
                Add {missing.length} found on file
              </Button>
              : undefined}
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Supplies</th>
                  <th>Where</th>
                  <th>Who we ask</th>
                  <th>Terms</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((v) => {
                  const asked = quoteRecipients(v);
                  const retired = v.active === false;
                  return (
                    <tr key={v.id}>
                      <td data-head className="strong">
                        <span className="cell-id">
                          <span className="obj-tile obj-tile-md" data-obj={toneOf(vendorLabel(v))} aria-hidden>
                            {initialsOf(vendorLabel(v))}
                          </span>
                          <span className="id-words">
                            <button
                              type="button"
                              className="row-open"
                              onClick={() => { setIsNew(false); setEditing(v); }}
                            >
                              {vendorLabel(v)}
                            </button>
                            {v.gstin ? <span className="id-sub">{v.gstin}</span> : null}
                          </span>
                        </span>
                      </td>
                      <td data-label="Supplies" className="muted">
                        {(v.brands ?? []).length ? (v.brands ?? []).join(", ") : "—"}
                      </td>
                      <td data-label="Where" className="muted">
                        {[v.city, v.state].filter(Boolean).join(", ") || "—"}
                      </td>
                      {/* WHETHER THEY CAN BE ASKED AT ALL, on the row. A
                          supplier with no email cannot receive a
                          requirement, and finding that out at the moment
                          you try to send one is finding out too late. */}
                      <td data-label="Who we ask">
                        {asked.length === 0
                          ? <Chip tone="warn">No email yet</Chip>
                          : <span title={asked.map((c) => c.email).join(", ")}>
                            {asked[0]?.name || asked[0]?.email}
                            {asked.length > 1 ? ` +${asked.length - 1}` : ""}
                          </span>}
                      </td>
                      <td data-label="Terms" className="muted">
                        {v.paymentTerms || "—"}
                        {v.leadTimeDays ? ` · ${v.leadTimeDays}d` : ""}
                      </td>
                      <td data-actions>
                        {retired ? <Chip tone="neutral">Retired</Chip> : null}
                        <Button size="sm" tone="quiet" onClick={() => { setIsNew(false); setEditing(v); }}>
                          Open
                        </Button>
                        {retired ? (
                          <Button
                            size="sm"
                            tone="quiet"
                            onClick={() => {
                              void reinstateVendor(v, companyId)
                                .then(() => { toast(`${vendorLabel(v)} is back in use.`, "good"); setReloads((n) => n + 1); })
                                .catch((e: unknown) => toast(e instanceof Error ? e.message : "That did not save.", "bad"));
                            }}
                          >
                            Put back
                          </Button>
                        ) : (
                          <Button size="sm" tone="quiet" onClick={() => setRetiring(v)}>Retire</Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Confirm
        open={!!retiring}
        title={retiring ? `Retire ${vendorLabel(retiring)}?` : "Retire supplier?"}
        body="They stop being offered on new requirements. Nothing already raised against them changes, and you can put them back at any time."
        confirmLabel="Retire"
        onConfirm={() => {
          const v = retiring;
          if (!v) return;
          setRetiring(null);
          void retireVendor(v, companyId)
            .then(() => { toast(`${vendorLabel(v)} retired.`, "good"); setReloads((n) => n + 1); })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : "That did not save.", "bad"));
        }}
        onCancel={() => setRetiring(null)}
      />

      {editing ? (
        <VendorSheet
          open
          vendor={editing}
          isNew={isNew}
          onSave={(next) => void save(next)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </main>
  );
}
