-- Let the API role maintain only the public profile of an institution.
-- Identity, lifecycle status and settings stay outside this grant.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'courseplatform_runtime') then
    grant update (public_profile_json, public_listing_status, updated_at)
      on table courseplatform.organizations to courseplatform_runtime;

    if not exists (
      select 1 from pg_policies
      where schemaname = 'courseplatform' and tablename = 'organizations'
        and policyname = 'courseplatform_runtime_profile_update'
    ) then
      create policy courseplatform_runtime_profile_update
        on courseplatform.organizations
        for update to courseplatform_runtime
        using (true) with check (true);
    end if;
  end if;
end
$$;
