-- M4: permitir provisionamento explícito, preservando a revisão e os dados.
-- O pedido só pode apontar para uma organização depois da operação
-- transacional da administração global. Nenhuma organização é criada aqui.

set lock_timeout = '5s';
set statement_timeout = '120s';

-- O gatilho legado associa automaticamente staff à instituição inicial.
-- Perfis criados para outra instituição não podem herdar esse acesso.
alter table courseplatform.admins
  add column if not exists default_membership_exempt boolean not null default false;

create or replace function courseplatform.sync_default_admin_membership()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, courseplatform
as $$
declare
  effective_role text;
  effective_status text;
begin
  if new.default_membership_exempt then
    return new;
  end if;

  effective_role := case upper(new.role)
    when 'OWNER' then 'OWNER'
    when 'ADMIN' then 'ADMIN'
    when 'ADMINISTRATOR' then 'ADMIN'
    else 'REVIEWER'
  end;
  effective_status := case when new.status = 'ACTIVE' then 'ACTIVE' else 'SUSPENDED' end;

  update courseplatform.organization_memberships
  set membership_role = effective_role,
      status = effective_status,
      updated_at = coalesce(new.updated_at, now())
  where organization_id = 'ORG-LMTWEBNAIRS'
    and admin_id = new.admin_id;

  if not found then
    insert into courseplatform.organization_memberships
      (membership_id, organization_id, admin_id, membership_role, status, created_at, updated_at)
    values (
      'MEM-' || upper(substr(md5('ORG-LMTWEBNAIRS:STAFF:' || new.admin_id), 1, 20)),
      'ORG-LMTWEBNAIRS',
      new.admin_id,
      effective_role,
      effective_status,
      coalesce(new.created_at, now()),
      coalesce(new.updated_at, now())
    );
  end if;
  return new;
end
$$;

revoke all on function courseplatform.sync_default_admin_membership()
  from public, anon, authenticated;

alter table courseplatform.organization_onboarding_requests
  drop constraint if exists organization_onboarding_not_provisioned_check;
alter table courseplatform.organization_onboarding_requests
  drop constraint if exists organization_onboarding_status_check;

alter table courseplatform.organization_onboarding_requests
  add constraint organization_onboarding_status_check
  check (status in (
    'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFORMATION',
    'READY_FOR_PROVISIONING', 'PROVISIONED', 'REJECTED', 'CANCELLED'
  )) not valid;

alter table courseplatform.organization_onboarding_requests
  add constraint organization_onboarding_provisioned_consistency_check
  check ((status = 'PROVISIONED') = (provisioned_organization_id is not null)) not valid;

alter table courseplatform.organization_onboarding_requests
  validate constraint organization_onboarding_status_check;
alter table courseplatform.organization_onboarding_requests
  validate constraint organization_onboarding_provisioned_consistency_check;

create unique index if not exists uq_onboarding_provisioned_organization
  on courseplatform.organization_onboarding_requests(provisioned_organization_id)
  where provisioned_organization_id is not null;

insert into courseplatform.schema_versions(component, version, applied_at)
values ('application', 20261013090000, now())
on conflict (component) do update
set version = excluded.version,
    applied_at = excluded.applied_at
where courseplatform.schema_versions.version < excluded.version;
