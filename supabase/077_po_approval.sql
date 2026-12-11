-- Purchase orders have to be approved by an Admin before they go out.
--
-- SCHEMA CHANGE: adds five columns to `purchase_orders`, two tables, one
-- trigger and four functions. Nothing is dropped and no data is deleted.
-- Safe to re-run.
--
-- ── WHY THIS IS IN THE DATABASE ──────────────────────────────────────
--
-- A purchase order is the company promising to pay somebody. A quotation
-- can be ignored by the person who receives it; a purchase order, once a
-- supplier acts on it, is a bill. Asked for in these words: "if someone
-- is making PO on behalf of company, then it must be approved by the
-- admin/director, then only it can proceed further."
--
-- The browser is the one place a determined person can change what the
-- code does, so a rule that lives only in the browser is a rule that
-- holds for everybody who does not want to break it. These are the parts
-- that hold regardless:
--
--   1. `approval_state` and the four columns beside it are NOT granted to
--      `authenticated`. A salesperson's own UPDATE cannot write them —
--      Postgres refuses the whole statement — whatever their browser
--      sends. They move only through request/decide/withdraw below,
--      which are security definer and check the role themselves.
--   2. Editing the money or the supplier on an approved order revokes the
--      approval, in a BEFORE trigger, before the row is written. Approve,
--      then add a zero, and it is a draft again.
--   3. Approving checks that the order has not changed since it was sent
--      for approval. An Admin approves what they read, not what the
--      document became while the tab was open.
--
-- Every decision, and every revocation, is written to an audit table that
-- nobody may update or delete.
--
-- ── WHY ADMIN ONLY ───────────────────────────────────────────────────
--
-- Manager is privileged elsewhere in this CRM: it reads and edits other
-- people's records. Reading is not spending. A Manager raises a purchase
-- order like anyone else and waits for an Admin.
--
-- An Admin raising one is already the approving authority, so it is
-- approved as they raise it — recorded with their name and the time, the
-- same as any other approval, so the audit trail always names a person.

/* ── what a purchase order remembers about its own approval ─────────── */

alter table public.purchase_orders
  add column if not exists approval_state text not null default 'draft';
alter table public.purchase_orders
  add column if not exists approved_by uuid references public.profiles (id);
alter table public.purchase_orders
  add column if not exists approved_at timestamptz;
/* The short reference printed on the PDF, so a supplier ringing to check
   has something to quote that is not a UUID. */
alter table public.purchase_orders
  add column if not exists approval_ref text;
/* THE NAME AS IT WAS ON THE DAY. Not read back off profiles at render
   time: a person who leaves and has their profile renamed must not
   silently rewrite who authorised last year's spending. */
alter table public.purchase_orders
  add column if not exists approved_by_name text;
/* What the order looked like when it was approved — see po_fingerprint. */
alter table public.purchase_orders
  add column if not exists approved_fingerprint text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'purchase_orders_approval_state_check'
  ) then
    alter table public.purchase_orders add constraint purchase_orders_approval_state_check
      check (approval_state in ('draft', 'pending', 'approved', 'rejected'));
  end if;
end $$;

create index if not exists purchase_orders_approval_idx
  on public.purchase_orders (company_id, approval_state);

/* ── what counts as a different order ───────────────────────────────── */

/*
 * The parts of a purchase order that commit money, as one string.
 *
 * NOT A HASH OF THE WHOLE BLOB. jsonb does not preserve key order — it
 * sorts them — and it does not preserve whitespace either, so hashing the
 * document would be stable, but it would also change when somebody fixed
 * a typo in the delivery note or ticked "don't chase this one". An
 * approval that lapses every time anybody touches anything is an approval
 * nobody trusts, and the Admins start approving without reading.
 *
 * So: the supplier, the currency, the tax treatment, the overall
 * discount, and every line's description, code, quantity, rate, discount
 * and tax rate. Change any of those and the thing the Admin approved is
 * not the thing being issued. Change the subject line, and it is.
 */
create or replace function public.po_fingerprint(p_data jsonb)
returns text language sql immutable as $$
  select md5(
    coalesce(p_data->>'vendorName', '')     || '|' ||
    coalesce(p_data->>'vendorGstin', '')    || '|' ||
    coalesce(p_data->>'currency', '')       || '|' ||
    coalesce(p_data->>'taxType', '')        || '|' ||
    coalesce(p_data->>'overallDiscType', '')|| '|' ||
    coalesce(p_data->>'overallDisc', '')    || '|' ||
    coalesce(p_data->>'roundOff', '')       || '|' ||
    coalesce((
      select string_agg(
               coalesce(i->>'desc', '') || '~' || coalesce(i->>'hsn', '')  || '~' ||
               coalesce(i->>'qty', '')  || '~' || coalesce(i->>'rate', '') || '~' ||
               coalesce(i->>'disc', '') || '~' || coalesce(i->>'gst', '')  || '~' ||
               coalesce(i->>'unit', ''),
               ';' order by ord)
        from jsonb_array_elements(
               case when jsonb_typeof(p_data->'items') = 'array'
                    then p_data->'items' else '[]'::jsonb end
             ) with ordinality as t(i, ord)
    ), '')
  )
$$;

/* ── the approval requests ──────────────────────────────────────────── */

create table if not exists public.purchase_order_approvals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.default_company_id()
    references public.companies (id) on delete cascade,
  /* purchase_orders.id is text in this schema. */
  po_id text not null,
  po_number text,
  requested_by uuid not null references public.profiles (id),
  requested_at timestamptz not null default now(),
  request_note text,
  /*
   * THE ORDER AS IT STOOD WHEN IT WAS SENT.
   *
   * No amount is kept here on purpose. An amount submitted by the
   * browser is an amount the browser chose, and a request that says
   * "₹10,000" against an order for ₹10,00,000 is exactly the thing this
   * whole feature exists to stop. The Admin's queue reads the live
   * purchase order and totals it the same way the editor does; this
   * fingerprint is what ties the decision to that document.
   */
  fingerprint text not null,
  /* pending | approved | rejected | withdrawn */
  state text not null default 'pending'
    check (state in ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists po_approvals_po_idx on public.purchase_order_approvals (po_id);
create index if not exists po_approvals_state_idx
  on public.purchase_order_approvals (company_id, state, requested_at desc);
/* One live request per order: asking twice while the first is still on
   the desk is the same conversation, not a new one. */
create unique index if not exists po_approvals_one_pending
  on public.purchase_order_approvals (po_id) where state = 'pending';

/*
 * The log. Append-only: no update or delete policy exists for anybody,
 * so a row written here cannot be altered through the API at all.
 *
 * requested | approved | rejected | withdrawn | revoked | auto_approved
 */
create table if not exists public.purchase_order_approval_log (
  id bigserial primary key,
  company_id uuid references public.companies (id) on delete cascade,
  approval_id uuid references public.purchase_order_approvals (id) on delete set null,
  po_id text not null,
  po_number text,
  action text not null,
  actor uuid references public.profiles (id),
  actor_name text,
  note text,
  fingerprint text,
  at timestamptz not null default now()
);

create index if not exists po_approval_log_po_idx
  on public.purchase_order_approval_log (po_id, at desc);

/* ── the trigger: nothing stays approved by accident ────────────────── */

create or replace function public.purchase_orders_approval_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_now text;
begin
  if tg_op = 'INSERT' then
    /* A NEW ORDER IS ALWAYS A DRAFT, whoever wrote the row and whatever
       they put in these columns. The only way to approved is through
       decide_po_approval, and an insert has never been through it. */
    new.approval_state := 'draft';
    new.approved_by := null;
    new.approved_at := null;
    new.approval_ref := null;
    new.approved_by_name := null;
    new.approved_fingerprint := null;
    return new;
  end if;

  /* Only the functions below move these columns. `authenticated` cannot
     reach them at all — the grants at the foot of this file see to that —
     but service_role bypasses column privileges, so the rule is restated
     where it cannot be bypassed. The functions set this flag for the
     length of their own transaction. */
  if coalesce(current_setting('techzoid.po_approval', true), '') <> 'on' then
    new.approval_state      := old.approval_state;
    new.approved_by         := old.approved_by;
    new.approved_at         := old.approved_at;
    new.approval_ref        := old.approval_ref;
    new.approved_by_name    := old.approved_by_name;
    new.approved_fingerprint := old.approved_fingerprint;
  end if;

  /*
   * THE EDIT THAT REVOKES.
   *
   * Approve an order for ₹40,000, then open it and add a zero. Without
   * this, the row still says approved, the PDF still prints the Admin's
   * name, and ₹4,00,000 leaves the building under a signature that was
   * never given. The fingerprint recorded at approval is compared with
   * what the row is about to become, and the approval simply stops.
   */
  if old.approval_state = 'approved'
     and public.po_fingerprint(new.data) is distinct from new.approved_fingerprint then
    v_now := public.po_fingerprint(new.data);

    insert into public.purchase_order_approval_log(
      company_id, po_id, po_number, action, actor, note, fingerprint)
    values (new.company_id, new.id, new.data->>'number', 'revoked', auth.uid(),
            'The order was edited after it was approved.', v_now);

    new.approval_state := 'draft';
    new.approved_by := null;
    new.approved_at := null;
    new.approval_ref := null;
    new.approved_by_name := null;
    new.approved_fingerprint := null;

    /* Any request still open against it is closed too, so the order
       cannot be approved against a fingerprint that no longer matches. */
    update public.purchase_order_approvals
       set state = 'withdrawn', updated_at = now(),
           decision_note = coalesce(decision_note, 'The order was edited after it was sent.')
     where po_id = new.id and state = 'pending';
  end if;

  return new;
end $$;

drop trigger if exists purchase_orders_approval_guard on public.purchase_orders;
create trigger purchase_orders_approval_guard
  before insert or update on public.purchase_orders
  for each row execute function public.purchase_orders_approval_guard();

/* ── asking ─────────────────────────────────────────────────────────── */

/* The short reference a supplier can quote. Eight characters from the
   approval's own id, which is unique and carries no meaning anybody can
   guess a different approval from. */
create or replace function public.po_approval_ref(p_approval uuid)
returns text language sql immutable as $$
  select upper(substr(replace(p_approval::text, '-', ''), 1, 4)) || '-' ||
         upper(substr(replace(p_approval::text, '-', ''), 5, 4))
$$;

create or replace function public.request_po_approval(p_po text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_po public.purchase_orders%rowtype;
  v_print text;
  v_name text;
  v_admin boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select * into v_po from public.purchase_orders where id = p_po;
  if v_po.id is null then raise exception 'no such purchase order'; end if;
  if not public.is_member(v_po.company_id) then
    raise exception 'not a member of that company';
  end if;
  if v_po.owner_id <> auth.uid() and not public.is_privileged_in(v_po.company_id) then
    raise exception 'that is not your purchase order';
  end if;
  if v_po.approval_state = 'approved' then
    raise exception 'that purchase order is already approved';
  end if;
  if v_po.approval_state = 'pending' then
    raise exception 'that purchase order is already with an Admin';
  end if;
  if jsonb_array_length(
       case when jsonb_typeof(v_po.data->'items') = 'array'
            then v_po.data->'items' else '[]'::jsonb end) = 0 then
    raise exception 'a purchase order with no lines has nothing to approve';
  end if;
  if coalesce(btrim(coalesce(v_po.data->>'vendorName', '')), '') = '' then
    raise exception 'say who the supplier is before sending it for approval';
  end if;

  v_print := public.po_fingerprint(v_po.data);
  select name into v_name from public.profiles where id = auth.uid();
  v_admin := public.is_admin_in(v_po.company_id);

  insert into public.purchase_order_approvals(
    company_id, po_id, po_number, requested_by, request_note, fingerprint, state)
  values (v_po.company_id, v_po.id, nullif(btrim(coalesce(v_po.data->>'number', '')), ''),
          auth.uid(), nullif(btrim(coalesce(p_note, '')), ''), v_print,
          case when v_admin then 'approved' else 'pending' end)
  returning id into v_id;

  perform set_config('techzoid.po_approval', 'on', true);

  if v_admin then
    /*
     * AN ADMIN RAISING ONE IS THE APPROVING AUTHORITY. There is no second
     * click to make, and pretending otherwise would mean a single-Admin
     * company could never issue a purchase order at all. It is still a
     * decision on the record, with their name and the time on it, and it
     * still appears in the log — so "who authorised this" always has an
     * answer, and that answer is never "the system".
     */
    update public.purchase_order_approvals
       set decided_by = auth.uid(), decided_at = now(),
           decision_note = 'Raised by an Admin, who is the approving authority.',
           updated_at = now()
     where id = v_id;

    update public.purchase_orders
       set approval_state = 'approved', approved_by = auth.uid(), approved_at = now(),
           approval_ref = public.po_approval_ref(v_id), approved_by_name = v_name,
           approved_fingerprint = v_print, updated_at = now()
     where id = v_po.id;

    insert into public.purchase_order_approval_log(
      company_id, approval_id, po_id, po_number, action, actor, actor_name, fingerprint)
    values (v_po.company_id, v_id, v_po.id, v_po.data->>'number', 'auto_approved',
            auth.uid(), v_name, v_print);
  else
    update public.purchase_orders
       set approval_state = 'pending', updated_at = now()
     where id = v_po.id;

    insert into public.purchase_order_approval_log(
      company_id, approval_id, po_id, po_number, action, actor, actor_name, note, fingerprint)
    values (v_po.company_id, v_id, v_po.id, v_po.data->>'number', 'requested',
            auth.uid(), v_name, nullif(btrim(coalesce(p_note, '')), ''), v_print);
  end if;

  perform set_config('techzoid.po_approval', 'off', true);
  return v_id;
end $$;

/* ── deciding ───────────────────────────────────────────────────────── */

create or replace function public.decide_po_approval(
  p_approval uuid, p_decision text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_company uuid;
  v_po text;
  v_state text;
  v_print text;
  v_live text;
  v_data jsonb;
  v_name text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select a.company_id, a.po_id, a.state, a.fingerprint
    into v_company, v_po, v_state, v_print
    from public.purchase_order_approvals a where a.id = p_approval;
  if v_company is null then raise exception 'no such approval request'; end if;

  if not public.is_admin_in(v_company) then
    raise exception 'only an Admin can approve a purchase order';
  end if;
  if v_state <> 'pending' then
    raise exception 'that request was already %', v_state;
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'a decision is approved or rejected';
  end if;
  /* A rejection without a reason sends the salesperson back to a supplier
     with nothing to say. */
  if p_decision = 'rejected' and coalesce(btrim(coalesce(p_note, '')), '') = '' then
    raise exception 'say why it is rejected, so it can be put right';
  end if;

  select data into v_data from public.purchase_orders where id = v_po;
  if v_data is null then raise exception 'that purchase order no longer exists'; end if;

  /*
   * WHAT THE ADMIN READ IS WHAT THE ADMIN APPROVES.
   *
   * The order can be edited while the request sits on the desk — the
   * trigger withdraws the request when that happens, but a request made
   * and edited inside one transaction, or any path that gets a changed
   * document past it, must not be approvable. The fingerprint recorded
   * when it was sent is compared with the document as it stands now.
   */
  v_live := public.po_fingerprint(v_data);
  if p_decision = 'approved' and v_live is distinct from v_print then
    raise exception 'that purchase order changed after it was sent for approval — ask for it again';
  end if;

  select name into v_name from public.profiles where id = auth.uid();

  update public.purchase_order_approvals
     set state = p_decision, decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
   where id = p_approval;

  perform set_config('techzoid.po_approval', 'on', true);

  if p_decision = 'approved' then
    update public.purchase_orders
       set approval_state = 'approved', approved_by = auth.uid(), approved_at = now(),
           approval_ref = public.po_approval_ref(p_approval), approved_by_name = v_name,
           approved_fingerprint = v_print, updated_at = now()
     where id = v_po;
  else
    update public.purchase_orders
       set approval_state = 'rejected', approved_by = null, approved_at = null,
           approval_ref = null, approved_by_name = null, approved_fingerprint = null,
           updated_at = now()
     where id = v_po;
  end if;

  insert into public.purchase_order_approval_log(
    company_id, approval_id, po_id, po_number, action, actor, actor_name, note, fingerprint)
  values (v_company, p_approval, v_po, v_data->>'number', p_decision, auth.uid(), v_name,
          nullif(btrim(coalesce(p_note, '')), ''), v_print);

  perform set_config('techzoid.po_approval', 'off', true);
end $$;

/* ── taking it back ─────────────────────────────────────────────────── */

create or replace function public.withdraw_po_approval(p_approval uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_company uuid;
  v_po text;
  v_state text;
  v_by uuid;
  v_name text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select company_id, po_id, state, requested_by
    into v_company, v_po, v_state, v_by
    from public.purchase_order_approvals where id = p_approval;
  if v_company is null then raise exception 'no such approval request'; end if;
  if v_state <> 'pending' then raise exception 'that request was already %', v_state; end if;
  if v_by <> auth.uid() and not public.is_admin_in(v_company) then
    raise exception 'that is not your request';
  end if;

  select name into v_name from public.profiles where id = auth.uid();

  update public.purchase_order_approvals
     set state = 'withdrawn', updated_at = now() where id = p_approval;

  perform set_config('techzoid.po_approval', 'on', true);
  update public.purchase_orders set approval_state = 'draft', updated_at = now()
   where id = v_po and approval_state = 'pending';
  perform set_config('techzoid.po_approval', 'off', true);

  insert into public.purchase_order_approval_log(
    company_id, approval_id, po_id, action, actor, actor_name)
  values (v_company, p_approval, v_po, 'withdrawn', auth.uid(), v_name);
end $$;

/* ── who may read what ──────────────────────────────────────────────── */

alter table public.purchase_order_approvals enable row level security;
alter table public.purchase_order_approval_log enable row level security;

do $$
begin
  /* The person who asked sees their own request; an Admin or Manager sees
     every request in the company, because a Manager chasing a supplier
     needs to know whether the order has cleared even though they cannot
     clear it themselves. */
  execute 'drop policy if exists po_approvals_select on public.purchase_order_approvals';
  execute 'create policy po_approvals_select on public.purchase_order_approvals for select
    using (requested_by = auth.uid() or public.is_privileged_in(company_id))';

  /* NO INSERT, UPDATE OR DELETE POLICY, for anybody. Every write goes
     through the three functions above, which are security definer and
     check the role for themselves. A table nobody can write directly is
     a table whose state means something. */

  execute 'drop policy if exists po_approval_log_select on public.purchase_order_approval_log';
  execute 'create policy po_approval_log_select on public.purchase_order_approval_log for select
    using (public.is_privileged_in(company_id))';
end $$;

/* ── the grants that do the work ────────────────────────────────────── */

do $$
begin
  /*
   * A COLUMN-LEVEL REVOKE CANNOT CLAW BACK A TABLE-LEVEL GRANT, and
   * Supabase grants `authenticated` everything on every new table in
   * `public` through `alter default privileges`. So the table-level
   * grant goes first and the columns are handed back by name.
   *
   * What is NOT in the update list: approval_state, approved_by,
   * approved_at, approval_ref, approved_by_name, approved_fingerprint.
   * Postgres refuses an UPDATE statement that touches a column the role
   * has no privilege on — the whole statement, not just that column — so
   * a browser that tries to write itself an approval gets nothing saved
   * at all, which is the behaviour we want.
   */
  execute 'revoke insert, update on public.purchase_orders from authenticated';
  execute 'grant insert (id, owner_id, company_id, customer_id, data, created_at, updated_at)
             on public.purchase_orders to authenticated';
  /* Exactly the columns the app's own upsert writes, and no more. It
     sends id, owner_id, company_id, customer_id, data and updated_at on
     every save, and an ON CONFLICT DO UPDATE needs the privilege for
     each one it sets — leave one out and every save of every purchase
     order fails. */
  execute 'grant update (id, owner_id, company_id, customer_id, data, updated_at)
             on public.purchase_orders to authenticated';

  execute 'revoke insert, update, delete on public.purchase_order_approvals from authenticated';
  execute 'revoke insert, update, delete on public.purchase_order_approval_log from authenticated';
end $$;

grant execute on function public.request_po_approval(text, text) to authenticated;
grant execute on function public.decide_po_approval(uuid, text, text) to authenticated;
grant execute on function public.withdraw_po_approval(uuid) to authenticated;
grant execute on function public.po_approval_ref(uuid) to authenticated;
/* po_fingerprint is not granted: it is the renderer's own business and a
   browser has no reason to compute one. */
revoke execute on function public.po_fingerprint(jsonb) from public, anon, authenticated;

/* Live sync, so an Admin's decision reaches the salesperson's screen
   without a refresh. */
do $$
begin
  /* The publication itself is checked first. A workspace that has not
     enabled realtime has no `supabase_realtime` at all, and the inner
     test alone reads false there and then fails on the ALTER. */
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'purchase_order_approvals'
  ) then
    alter publication supabase_realtime add table public.purchase_order_approvals;
  end if;
end $$;
