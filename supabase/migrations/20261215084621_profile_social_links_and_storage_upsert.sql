alter table public.profiles
  add column if not exists social_links jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_social_links_object_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_social_links_object_check
      check (
        jsonb_typeof(social_links) = 'object'
        and octet_length(social_links::text) <= 2048
      );
  end if;

  if not exists (
    select 1
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'job-circulars: poster update'
  ) then
    create policy "job-circulars: poster update"
      on storage.objects for update to authenticated
      using (
        bucket_id = 'job-circulars'
        and owner = (select auth.uid())
      )
      with check (
        bucket_id = 'job-circulars'
        and public.can_post_jobs()
        and (storage.foldername(name))[1] = (select auth.uid())::text
      );
  end if;
end $$;
