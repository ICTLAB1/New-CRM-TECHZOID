import { getDb, hasBackend } from "./backend";

/**
 * The redemption steps we keep per vendor, so they are written once and
 * checked rather than retyped and guessed.
 *
 * NO UPSERT. Postgres can only take `on conflict` against a named
 * constraint or an exact column list, and the uniqueness here is on an
 * EXPRESSION — lower(btrim(oem)) — so that "Microsoft" and " microsoft "
 * cannot become two disagreeing sets of steps. Read, then update or
 * insert, is the honest way to do that from a client.
 *
 * The race it leaves is two people saving steps for the same vendor in
 * the same second, and the loser's insert hits the unique index and
 * raises. That is the right outcome: one of them gets told rather than
 * one of them silently winning, and nothing is lost that was not typed
 * ten seconds ago.
 */

const key = (oem: unknown): string => String(oem ?? "").trim();

/**
 * The stored steps for a vendor, or "" when none are kept yet.
 *
 * NEVER THROWS. This runs while somebody is typing a vendor name into
 * the dialog; a lookup that fails should leave the box as they left it,
 * not interrupt them with an error about a convenience.
 */
export async function loadRedemptionSteps(oem: string): Promise<string> {
  const name = key(oem);
  if (!name || !hasBackend()) return "";
  try {
    const { data, error } = await getDb()
      .from("redemption_steps")
      .select("steps, oem")
      .ilike("oem", name)
      .limit(1);
    if (error) return "";
    const row = (Array.isArray(data) ? data : [])[0] as { steps?: unknown } | undefined;
    return String(row?.steps ?? "");
  } catch {
    return "";
  }
}

/**
 * Write the steps for a vendor.
 *
 * THROWS, unlike the read. Saving is something the sender deliberately
 * asked for by ticking the box, so a failure is theirs to know about —
 * otherwise they type the same paragraph again next month believing it
 * was kept.
 */
export async function saveRedemptionSteps(oem: string, steps: string): Promise<void> {
  const name = key(oem);
  if (!name) throw new Error("Name the vendor these steps are for.");
  if (!hasBackend()) throw new Error("Not connected to the database, so the steps cannot be kept.");

  const db = getDb();
  const { data, error: readErr } = await db
    .from("redemption_steps")
    .select("id")
    .ilike("oem", name)
    .limit(1);
  if (readErr) throw new Error(readErr.message || "The steps could not be looked up.");

  const existing = (Array.isArray(data) ? data : [])[0] as { id?: string } | undefined;
  const { error } = existing?.id
    ? await db.from("redemption_steps")
        .update({ steps, updated_at: new Date().toISOString() })
        .eq("id", existing.id)
    : await db.from("redemption_steps").insert({ oem: name, steps });

  if (error) throw new Error(error.message || "The steps could not be saved.");
}

/** Vendors we already keep steps for, for the dialog's suggestions. */
export async function vendorsWithSteps(): Promise<string[]> {
  if (!hasBackend()) return [];
  try {
    const { data, error } = await getDb().from("redemption_steps").select("oem").order("oem");
    if (error) return [];
    return (Array.isArray(data) ? data : [])
      .map((r) => String((r as { oem?: unknown })?.oem ?? "").trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}
