/**
 * Reassigning a customer moves everything already tied to them.
 *
 * Row-level security scopes a salesperson to the records they own. Handing
 * over a customer without moving their quotations, proformas, orders,
 * challans and subscriptions leaves the new owner able to see the account and
 * nothing that happened on it — which reads as data loss, not as a handover.
 *
 * Challans hang off orders rather than customers, so they follow the orders
 * that moved rather than being matched on customer directly.
 */

export interface OwnedRecord {
  id: string;
  ownerId: string;
  customerId?: string | null;
  orderId?: string | null;
}

export interface Workspace {
  quotes: OwnedRecord[];
  proformas: OwnedRecord[];
  orders: OwnedRecord[];
  challans: OwnedRecord[];
  subscriptions: OwnedRecord[];
}

export interface CascadeResult<T extends Workspace> {
  workspace: T;
  /** How many related records moved. Reported to the user — a silent
   *  handover of forty records is worse than a noisy one. */
  moved: number;
}

export function cascadeReassign<T extends Workspace>(
  workspace: T,
  customerId: string,
  newOwnerId: string,
): CascadeResult<T> {
  let moved = 0;
  const movedOrderIds = new Set<string>();

  const byCustomer = (list: OwnedRecord[]): OwnedRecord[] =>
    list.map((x) => {
      if (x.customerId !== customerId) return x;
      moved++;
      return { ...x, ownerId: newOwnerId };
    });

  const quotes = byCustomer(workspace.quotes);
  const proformas = byCustomer(workspace.proformas);
  const subscriptions = byCustomer(workspace.subscriptions);

  const orders = workspace.orders.map((x) => {
    if (x.customerId !== customerId) return x;
    movedOrderIds.add(x.id);
    moved++;
    return { ...x, ownerId: newOwnerId };
  });

  const challans = workspace.challans.map((x) => {
    if (!x.orderId || !movedOrderIds.has(x.orderId)) return x;
    moved++;
    return { ...x, ownerId: newOwnerId };
  });

  return {
    workspace: { ...workspace, quotes, proformas, orders, challans, subscriptions },
    moved,
  };
}

/**
 * How many records a reassignment WOULD move, without moving them.
 *
 * The toast after a handover already says how many went with the customer.
 * That is the wrong moment to learn it: by then forty quotations have
 * changed hands and the only way back is forty more edits. An admin about
 * to hand an account over should be told the size of what they are moving
 * while they can still decide not to.
 *
 * Counts exactly what `cascadeReassign` moves, by the same rules — records
 * tied to the customer, plus the challans hanging off the orders that go
 * with them — so the number promised and the number moved cannot disagree.
 * Records already owned by the new owner are counted: they belong to the
 * handover even if moving them changes nothing, and saying "12 records"
 * and moving 12 is easier to trust than a figure that quietly nets off.
 */
export function countRelated(workspace: Workspace, customerId: string): number {
  const movedOrderIds = new Set<string>();
  let n = 0;

  for (const list of [workspace.quotes, workspace.proformas, workspace.subscriptions]) {
    for (const x of list) if (x.customerId === customerId) n++;
  }
  for (const x of workspace.orders) {
    if (x.customerId !== customerId) continue;
    movedOrderIds.add(x.id);
    n++;
  }
  for (const x of workspace.challans) {
    if (x.orderId && movedOrderIds.has(x.orderId)) n++;
  }
  return n;
}
