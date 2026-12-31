-- M7, passo 1: regra de inscrição, prazo e preço por edição/turma.
-- Migração aditiva e repetível: nenhuma turma existente fica visível nem aceita
-- inscrições online; as matrículas históricas ficam com origem STAFF.
set lock_timeout = '5s';
set statement_timeout = '120s';

alter table courseplatform.course_offerings
  add column if not exists enrollment_policy text,
  add column if not exists public_visible boolean not null default false,
  add column if not exists enrollment_opens_at timestamptz,
  add column if not exists enrollment_closes_at timestamptz,
  add column if not exists external_enrollment_url text,
  add column if not exists price_kind text,
  add column if not exists price_amount numeric(12, 2),
  add column if not exists price_currency text;

-- Um CHECK aceita NULL como válido; por isso as regras usam "is [not] distinct from".
alter table courseplatform.course_offerings
  drop constraint if exists course_offerings_enrollment_policy_check,
  drop constraint if exists course_offerings_enrollment_window_check,
  drop constraint if exists course_offerings_external_url_check,
  drop constraint if exists course_offerings_price_check,
  drop constraint if exists course_offerings_open_is_free_check,
  drop constraint if exists course_offerings_public_ready_check;

alter table courseplatform.course_offerings
  add constraint course_offerings_enrollment_policy_check
    check (enrollment_policy in ('OPEN', 'APPLICATION', 'INVITE_ONLY', 'EXTERNAL')),
  add constraint course_offerings_enrollment_window_check
    check (enrollment_opens_at is null or enrollment_closes_at is null
           or enrollment_closes_at > enrollment_opens_at),
  add constraint course_offerings_external_url_check
    check (
      (enrollment_policy is not distinct from 'EXTERNAL') = (external_enrollment_url is not null)
      and (external_enrollment_url is null
           or (external_enrollment_url ~ '^https://[^[:space:]/]+[^[:space:]]*$'
               and length(external_enrollment_url) <= 2048))
    ),
  add constraint course_offerings_price_check
    check (
      (price_kind is null or price_kind in ('FREE', 'PAID', 'ON_REQUEST'))
      and (price_kind is not distinct from 'PAID') = (price_amount is not null)
      and (price_kind is not distinct from 'PAID') = (price_currency is not null)
      -- NaN é maior do que qualquer número no PostgreSQL; tem de ser recusado à parte.
      and (price_amount is null or (price_amount > 0 and price_amount <> 'NaN'))
      and (price_currency is null or price_currency ~ '^[A-Z]{3}$')
    ),
  add constraint course_offerings_open_is_free_check
    check (enrollment_policy is distinct from 'OPEN' or price_kind is not distinct from 'FREE'),
  add constraint course_offerings_public_ready_check
    check (not public_visible or (enrollment_policy is not null and price_kind is not null));

alter table courseplatform.enrollments
  add column if not exists enrollment_source text not null default 'STAFF';
alter table courseplatform.enrollments
  drop constraint if exists enrollments_source_check;
alter table courseplatform.enrollments
  add constraint enrollments_source_check
    check (enrollment_source in ('STAFF', 'SELF', 'APPLICATION'));

insert into courseplatform.schema_versions(component, version, applied_at)
values ('enrollment', 20261231040000, now())
on conflict (component) do update
set version = excluded.version, applied_at = excluded.applied_at
where courseplatform.schema_versions.version < excluded.version;
