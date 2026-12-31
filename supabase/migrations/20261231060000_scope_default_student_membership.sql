-- Isolamento: um estudante criado por outra instituicao nao pode herdar acesso
-- a instituicao inicial. Segue o contrato ja usado em admins (M4).
--
-- Publicar primeiro o backend que aceita 20261013090000 e 20261231060000 e so
-- depois aplicar este ficheiro: o backend anterior recusa a nova versao e o site
-- ficaria indisponivel. Entre os dois passos, so a criacao de estudantes falha.

set lock_timeout = '5s';
set statement_timeout = '120s';

alter table courseplatform.students
  add column if not exists default_membership_exempt boolean not null default false;

-- Quem ja pertence apenas a outra instituicao fica fora do gatilho legado.
update courseplatform.students student
set default_membership_exempt = true
where not student.default_membership_exempt
  and exists (
    select 1 from courseplatform.organization_memberships membership
    where membership.student_id = student.student_id
  )
  and not exists (
    select 1 from courseplatform.organization_memberships membership
    where membership.student_id = student.student_id
      and membership.organization_id = 'ORG-LMTWEBNAIRS'
  );

create or replace function courseplatform.sync_default_student_membership()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, courseplatform
as $$
begin
  if new.default_membership_exempt then
    return new;
  end if;

  -- "update of status" dispara mesmo quando o valor nao muda. Sem esta guarda,
  -- redefinir a palavra-passe reativava uma membership suspensa pelo staff.
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  insert into courseplatform.organization_memberships
    (membership_id, organization_id, student_id, membership_role, status, created_at, updated_at)
  values (
    'MEM-' || upper(substr(md5('ORG-LMTWEBNAIRS:STUDENT:' || new.student_id), 1, 20)),
    'ORG-LMTWEBNAIRS',
    new.student_id,
    'STUDENT',
    case when new.status = 'ACTIVE' then 'ACTIVE' else 'SUSPENDED' end,
    coalesce(new.created_at, now()),
    coalesce(new.updated_at, now())
  )
  on conflict (organization_id, student_id, membership_role)
    where student_id is not null
  do update set
    status = excluded.status,
    updated_at = excluded.updated_at;
  return new;
end
$$;

revoke all on function courseplatform.sync_default_student_membership()
  from public, anon, authenticated;

-- Criar estudantes e gerir staff escreve memberships diretamente. A role da API
-- so tinha leitura, porque antes apenas o gatilho escrevia nesta tabela.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'courseplatform_runtime') then
    grant insert, update, delete on table courseplatform.organization_memberships
      to courseplatform_runtime;
    if not exists (
      select 1 from pg_policies
      where schemaname = 'courseplatform'
        and tablename = 'organization_memberships'
        and policyname = 'courseplatform_runtime_write'
    ) then
      create policy courseplatform_runtime_write
        on courseplatform.organization_memberships
        for all to courseplatform_runtime using (true) with check (true);
    end if;
  end if;
end
$$;

insert into courseplatform.schema_versions(component, version, applied_at)
values ('application', 20261231060000, now())
on conflict (component) do update
set version = excluded.version,
    applied_at = excluded.applied_at
where courseplatform.schema_versions.version < excluded.version;
