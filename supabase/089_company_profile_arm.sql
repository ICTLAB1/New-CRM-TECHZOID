-- A company profile PER ARM, because the arms are different companies.
--
-- SCHEMA CHANGE: adds one column to company_profiles and widens its
-- primary key. No row is deleted, no policy is loosened, and every
-- existing row keeps working — see the default below.
--
-- ── WHY ──────────────────────────────────────────────────────────────
--
-- A quotation to a customer in Dubai went out with the Indian company's
-- name on the letterhead and TechZoid_Company_Profile.pdf attached. The
-- letterhead is fixed. The attachment is this.
--
-- company_profiles had company_id as its primary key, so a CRM company
-- could hold exactly one profile. TechZoid trades as two legal persons —
-- TechZoid Technologies Private Limited in India and TechZoid
-- Technologies - F.Z.E in Ajman Free Zone — and the Indian company's
-- profile introduces the wrong one to a UAE customer. It describes a
-- different registration, a different address and a different company.
--
-- ── WHY A COLUMN AND NOT A SECOND TABLE ──────────────────────────────
--
-- Everything about a profile is the same whichever arm it belongs to:
-- the size limit, the PDF-only rule, the base64 storage, the policies,
-- the once-per-customer send record. The only thing that differs is
-- which company it describes. A second table would duplicate all of it
-- and then drift from it.
--
-- ── EXISTING ROWS ────────────────────────────────────────────────────
--
-- They become the 'default' arm, which is what every document that is
-- not diverted to another arm asks for. So nothing changes for India,
-- for exports, or for any other tenant on this CRM: they keep the one
-- profile they already have and keep finding it under the same key.

alter table public.company_profiles
  add column if not exists arm text not null default 'default';

/* The old key was company_id alone. Widening it is what allows a second
   row per company, and dropping it first is the only way, because a table
   has one primary key.

   Written as plain DDL rather than wrapped in a do-block, and re-runnable
   as it stands: infra/migrate.sh applies every file on every deploy, so
   the drop is conditional and the add always follows it. An earlier draft
   hid this inside `do $$ ... end $$` for the same idempotency, and
   src/data/upsertKeys.test.ts — which reads the migrations to check that
   every onConflict names a key the database can actually match — could
   not see the key through it and failed the build. It was right to: a key
   nothing can read is a key nobody can check.

   Safe to drop and re-add: nothing references company_profiles, so there
   is no foreign key depending on this index. */
alter table public.company_profiles
  drop constraint if exists company_profiles_pkey;
alter table public.company_profiles
  add constraint company_profiles_pkey primary key (company_id, arm);

/* An arm is an identifier the application chooses, not free text a
   customer can reach. Kept short and simple so a typo cannot quietly
   create a third profile nobody can find. */
alter table public.company_profiles
  drop constraint if exists company_profiles_arm_sane;
alter table public.company_profiles
  add constraint company_profiles_arm_sane
  check (arm ~ '^[a-z][a-z0-9_-]{0,23}$');

comment on column public.company_profiles.arm is
  'Which legal arm this profile describes: ''default'' for the main '
  'company, ''uae'' for TechZoid Technologies - F.Z.E. A document asks '
  'for the arm issuing it and NEVER falls back to another one — sending '
  'the wrong company''s introduction is the bug this column exists for.';

/* The policies are unchanged and need no edit: all four are written
   against company_id, which is still on every row and still the thing
   that decides who may read or write it. Adding a column does not widen
   them, and a second row for the same company is governed by exactly the
   same membership test as the first. */
