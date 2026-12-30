-- M5: a publicação pública é uma decisão editorial separada do curso.
-- Migração apenas aditiva: nenhum curso existente é publicado automaticamente.
begin;
set lock_timeout = '5s';
set statement_timeout = '120s';

create unique index if not exists uq_courses_organization_course
  on courseplatform.courses(organization_id, course_id);

create table if not exists courseplatform.catalog_entries (
  entry_id text primary key,
  organization_id text not null references courseplatform.organizations(organization_id) on delete restrict,
  course_id text not null,
  course_version_id text not null,
  slug text not null,
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'WITHDRAWN')),
  draft_json jsonb not null default '{}'::jsonb,
  published_snapshot_json jsonb,
  publication_number integer not null default 0 check (publication_number >= 0),
  created_by_admin_id text not null references courseplatform.admins(admin_id) on delete restrict,
  updated_by_admin_id text not null references courseplatform.admins(admin_id) on delete restrict,
  published_by_admin_id text references courseplatform.admins(admin_id) on delete restrict,
  published_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_entries_slug_check
    check (slug = lower(slug) and slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint catalog_entries_snapshot_check
    check (status <> 'PUBLISHED' or published_snapshot_json is not null),
  constraint catalog_entries_course_tenant_fkey
    foreign key (organization_id, course_id)
    references courseplatform.courses(organization_id, course_id) on delete restrict,
  constraint catalog_entries_version_course_fkey
    foreign key (course_version_id, course_id)
    references courseplatform.course_versions(course_version_id, course_id) on delete restrict,
  constraint catalog_entries_organization_entry_unique unique (organization_id, entry_id)
);

create unique index if not exists uq_catalog_entries_organization_slug
  on courseplatform.catalog_entries(organization_id, slug);
create index if not exists idx_catalog_entries_public
  on courseplatform.catalog_entries(organization_id, status, published_at desc, entry_id)
  where status = 'PUBLISHED';
create index if not exists idx_catalog_entries_course
  on courseplatform.catalog_entries(organization_id, course_id);

create table if not exists courseplatform.catalog_slug_redirects (
  organization_id text not null references courseplatform.organizations(organization_id) on delete restrict,
  old_slug text not null,
  entry_id text not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, old_slug),
  constraint catalog_redirect_slug_check
    check (old_slug = lower(old_slug) and old_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint catalog_redirect_entry_tenant_fkey
    foreign key (organization_id, entry_id)
    references courseplatform.catalog_entries(organization_id, entry_id) on delete restrict
);

create table if not exists courseplatform.catalog_publication_log (
  event_id bigint generated always as identity primary key,
  entry_id text not null,
  organization_id text not null references courseplatform.organizations(organization_id) on delete restrict,
  actor_admin_id text not null references courseplatform.admins(admin_id) on delete restrict,
  action text not null check (action in ('CREATED', 'UPDATED', 'SUBMITTED', 'PUBLISHED', 'WITHDRAWN', 'SLUG_CHANGED')),
  publication_number integer not null,
  snapshot_json jsonb,
  created_at timestamptz not null default now(),
  constraint catalog_log_entry_tenant_fkey
    foreign key (organization_id, entry_id)
    references courseplatform.catalog_entries(organization_id, entry_id) on delete restrict
);
create index if not exists idx_catalog_publication_log_entry
  on courseplatform.catalog_publication_log(entry_id, event_id desc);

revoke all on courseplatform.catalog_entries, courseplatform.catalog_slug_redirects,
  courseplatform.catalog_publication_log from public, anon, authenticated;

alter table courseplatform.catalog_entries enable row level security;
alter table courseplatform.catalog_slug_redirects enable row level security;
alter table courseplatform.catalog_publication_log enable row level security;

grant all on courseplatform.catalog_entries, courseplatform.catalog_slug_redirects,
  courseplatform.catalog_publication_log to service_role;
grant usage, select on sequence courseplatform.catalog_publication_log_event_id_seq to service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'courseplatform_runtime') then
    grant select, insert, update on courseplatform.catalog_entries,
      courseplatform.catalog_slug_redirects to courseplatform_runtime;
    grant select, insert on courseplatform.catalog_publication_log to courseplatform_runtime;
    grant usage, select on sequence courseplatform.catalog_publication_log_event_id_seq
      to courseplatform_runtime;
    if not exists (select 1 from pg_policies where schemaname = 'courseplatform'
      and tablename = 'catalog_entries' and policyname = 'catalog_entries_runtime') then
      create policy catalog_entries_runtime on courseplatform.catalog_entries
        for all to courseplatform_runtime using (true) with check (true);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'courseplatform'
      and tablename = 'catalog_slug_redirects' and policyname = 'catalog_redirects_runtime') then
      create policy catalog_redirects_runtime on courseplatform.catalog_slug_redirects
        for all to courseplatform_runtime using (true) with check (true);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'courseplatform'
      and tablename = 'catalog_publication_log' and policyname = 'catalog_log_runtime') then
      create policy catalog_log_runtime on courseplatform.catalog_publication_log
        for all to courseplatform_runtime using (true) with check (true);
    end if;
  end if;
end
$$;

insert into courseplatform.schema_versions(component, version, applied_at)
values ('editorial', 20261014090000, now())
on conflict (component) do update
set version = excluded.version, applied_at = excluded.applied_at
where courseplatform.schema_versions.version < excluded.version;

commit;
