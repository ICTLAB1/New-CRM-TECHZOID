#!/usr/bin/env bash
# Run the SQL tests against a throwaway Postgres.
#
# The discount floor is a trigger, and what was wrong with it was
# arithmetic inside that trigger — so it is run, not re-stated in
# JavaScript and asserted about. This builds only the tables the function
# under test touches, loads the real migrations, and executes the cases.
set -euo pipefail

PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
DATA=${DATA:-/var/lib/postgresql/sqltest}
PORT=${PORT:-55432}
HERE="$(cd "$(dirname "$0")" && pwd)"

export PATH="$PGBIN:$PATH"
command -v initdb >/dev/null || { echo "no postgres at $PGBIN — set PGBIN"; exit 2; }

cleanup() { su postgres -s /bin/bash -c "PATH=$PGBIN:\$PATH pg_ctl -D $DATA stop -m immediate" >/dev/null 2>&1 || true; }
trap cleanup EXIT

rm -rf "$DATA"; mkdir -p "$DATA"; chown postgres "$DATA"; chmod 700 "$DATA"
su postgres -s /bin/bash -c "PATH=$PGBIN:\$PATH initdb -D $DATA -U postgres -A trust" >/dev/null
su postgres -s /bin/bash -c "PATH=$PGBIN:\$PATH pg_ctl -D $DATA -o '-k /tmp -p $PORT -c listen_addresses=' -l $DATA/log start" >/dev/null
sleep 2

psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/fixture.sql"
psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../075_discount_floor_net.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/discount_floor.sql"

# ...and then it is taken away. Run on the same database, straight after
# the cases above have proved the lock was really holding — see the note
# at the top of discount_floor_removed.sql.
psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../079_drop_discount_approval.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/discount_floor_removed.sql"

psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../076_tenant_onboarding.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/tenant_onboarding.sql"

psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../077_po_approval.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/po_approval.sql"

psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../078_po_approval_grandfather.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/po_grandfather.sql"

# Buying: who may see a vendor's price. Run as the authenticated role
# rather than as postgres, because a superuser bypasses RLS.
psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../080_vendors_requisitions.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/vendors_requisition.sql"

# Advances: the serial cannot be spent twice, and who may read or delete
# a voucher. Run as the authenticated role, not as postgres.
psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../081_receipt_vouchers.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/receipt_vouchers.sql"

# The refund voucher shares the table and keeps its own series.
psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../082_refund_vouchers.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/refund_vouchers.sql"

# The vendor's invoice against a purchase order: one invoice per vendor
# once, and a bill that outlives the order it answered.
psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../083_purchase_bills.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/purchase_bills.sql"

# Who was asked for a price, and the one rule the send endpoint depends
# on: ON CONFLICT (requisition_id, vendor_id) must match a real index.
psql -h /tmp -p "$PORT" -U postgres -q -v ON_ERROR_STOP=1 -f "$HERE/../080_vendors_requisitions.sql"
psql -h /tmp -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -f "$HERE/requisition_vendors.sql"
