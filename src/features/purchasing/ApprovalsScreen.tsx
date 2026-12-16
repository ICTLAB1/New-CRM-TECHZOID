import { PageHead } from "../../app/AppShell";
import type { Role } from "../../domain/analytics/scope";
import { PoApprovalsTable } from "./PoApprovalsTable";

/**
 * The approvals inbox: purchase orders waiting for a director.
 *
 * ── WHAT USED TO BE HERE ─────────────────────────────────────────────
 *
 * A second queue, of discounts. A line priced below the price book's
 * minimum locked the quotation, and an Admin approved or refused the
 * discount here with the cost picture in front of them.
 *
 * REMOVED ON INSTRUCTION: "remove this discount approval thing." The
 * price book stays, and so does the minimum it states — as a price to
 * quote from, not a price nobody may go under. Nothing is blocked and
 * nothing has to be asked for; the trigger that refused to let such a
 * quotation be sent is dropped in
 * supabase/079_drop_discount_approval.sql.
 *
 * The requests and decisions already recorded are NOT deleted. They are
 * a record of discounts people actually granted, and a feature being
 * switched off is no reason to destroy the history it produced.
 *
 * Deciding a purchase order is refused to everyone but an Admin by the
 * database. The buttons are hidden for a Manager rather than shown and
 * failing, because a button that cannot work is a worse answer than no
 * button.
 */
export function ApprovalsScreen({ company, role, sellerState = "" }:
  { company: string; role: Role; sellerState?: string }) {
  return (
    <>
      <PageHead
        title="Approvals"
        sub={
          role === "Admin"
            ? "Purchase orders waiting to be authorised."
            : "Purchase orders waiting to be authorised. Deciding is an Admin's."
        }
      />
      <PoApprovalsTable company={company} role={role} sellerState={sellerState} />
    </>
  );
}
