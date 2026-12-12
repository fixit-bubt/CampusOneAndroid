-- Fix live RLS/Storage bugs, harden SECURITY DEFINER RPCs, fix realtime initplan,
-- and fix pg_cron timeouts + hardcoded secret.

-- 1. Storage SELECT policies so upsert: true (UpsertObjectProbe) succeeds on public buckets
drop policy if exists "photos: authenticated read" on storage.objects;
create policy "photos: authenticated read"
  on storage.objects for select to authenticated
  using (bucket_id = 'photos');

drop policy if exists "attachments: authenticated read" on storage.objects;
create policy "attachments: authenticated read"
  on storage.objects for select to authenticated
  using (bucket_id = 'attachments');

drop policy if exists "club-covers: authenticated read" on storage.objects;
create policy "club-covers: authenticated read"
  on storage.objects for select to authenticated
  using (bucket_id = 'club-covers');

-- 2. Private bucket for applicant resumes (keeps job-circulars public so circular flyers never break)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('job-resumes', 'job-resumes', false, 10485760, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = 10485760,
      allowed_mime_types = array['application/pdf'];

drop policy if exists "job-resumes: applicant upload" on storage.objects;
create policy "job-resumes: applicant upload"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'job-resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "job-resumes: applicant update" on storage.objects;
create policy "job-resumes: applicant update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'job-resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'job-resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "job-resumes: applicant delete" on storage.objects;
create policy "job-resumes: applicant delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'job-resumes'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "job-resumes: applicant or poster read" on storage.objects;
create policy "job-resumes: applicant or poster read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'job-resumes'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.is_admin()
      or exists (
        select 1
        from public.job_applications a
        join public.jobs j on j.id = a.job_id
        where a.student_id::text = (storage.foldername(objects.name))[1]
          and j.posted_by = (select auth.uid())
      )
    )
  );

-- 3. Allow upsert on announcement_reads without hitting 403/42501
drop policy if exists "ann_reads_update" on public.announcement_reads;
create policy "ann_reads_update"
  on public.announcement_reads for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 4. Safe soft-delete RPCs so SELECT policies keep deleted_at is null (zero leak on web/mobile)
create or replace function public.soft_delete_report(p_report_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  update public.reports
     set deleted_at = now()
   where id = p_report_id
     and deleted_at is null
     and (public.is_admin() or (reporter_id = v_uid and status = 'Open'));

  return found;
end;
$$;

revoke all on function public.soft_delete_report(uuid) from public, anon;
grant execute on function public.soft_delete_report(uuid) to authenticated;

create or replace function public.soft_delete_lost_found_item(p_item_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  update public.lost_found_items
     set deleted_at = now()
   where id = p_item_id
     and deleted_at is null
     and (public.is_admin() or (poster_id = v_uid and public.is_student()));

  return found;
end;
$$;

revoke all on function public.soft_delete_lost_found_item(uuid) from public, anon;
grant execute on function public.soft_delete_lost_found_item(uuid) to authenticated;

-- 5. Fix campus_reports() privacy leak while preserving exact return columns
create or replace function public.campus_reports(p_limit integer default 200)
returns table(
  id uuid,
  code text,
  category text,
  description text,
  building text,
  room text,
  status text,
  reporter_id uuid,
  reporter_name text,
  created_at timestamp with time zone
)
language sql
stable
security definer
set search_path = public
as $$
  select
    r.id,
    r.code,
    r.category,
    r.description,
    r.building,
    r.room,
    r.status,
    case
      when public.is_staff_or_admin() or r.reporter_id = (select auth.uid()) then r.reporter_id
      else null
    end as reporter_id,
    case
      when public.is_staff_or_admin() or r.reporter_id = (select auth.uid()) then p.full_name
      else null
    end as reporter_name,
    r.created_at
  from public.reports r
  left join public.profiles p on p.id = r.reporter_id
  where r.deleted_at is null
    and (
      public.is_staff_or_admin()
      or r.reporter_id = (select auth.uid())
      or (
        r.show_on_board
        and r.category <> 'Safety / Security'
        and r.status <> 'Rejected'
      )
    )
  order by r.created_at desc
  limit greatest(1, least(p_limit, 500));
$$;

-- 6. Guard close_intake_vote() and revoke direct client execution (internal helper only)
create or replace function public.close_intake_vote(p_vote_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vote      record;
  v_yes       int;
  v_no        int;
  v_total_crs int;
  v_passed    boolean;
begin
  select * into v_vote from public.study_intake_votes where id = p_vote_id for update;
  if not found or v_vote.status <> 'open' then return; end if;

  select
    count(*) filter (where ballot = 'yes'),
    count(*) filter (where ballot = 'no')
  into v_yes, v_no
  from public.study_intake_vote_ballots
  where vote_id = p_vote_id;

  select count(*) into v_total_crs
  from public.study_section_members m
  join public.study_sections s on s.id = m.section_id
  where s.intake_id = v_vote.intake_id
    and m.status = 'approved'
    and m.role = 'cr';

  if v_vote.closes_at > now()
     and (v_yes + v_no) < greatest(v_total_crs, 1)
     and not public.is_admin() then
    raise exception 'Vote cannot be closed before expiry unless all CRs have voted';
  end if;

  v_passed := v_yes > v_no;

  update public.study_intake_votes
  set status = 'closed',
      result = case when v_passed then 'passed' else 'failed' end
  where id = p_vote_id;

  if v_passed then
    update public.study_intakes
    set is_public = (v_vote.proposal = 'public')
    where id = v_vote.intake_id;
  end if;
end;
$$;

revoke all on function public.close_intake_vote(uuid) from public, anon, authenticated;

-- 7. Revoke EXECUTE from authenticated on trigger / event-trigger SECURITY DEFINER functions
revoke execute on function public.broadcast_message_change() from public, anon, authenticated;
revoke execute on function public.guard_jobs_columns() from public, anon, authenticated;
revoke execute on function public.increment_rides_posted() from public, anon, authenticated;
revoke execute on function public.notify_blood_pledge() from public, anon, authenticated;
revoke execute on function public.notify_blood_pledge_cancelled() from public, anon, authenticated;
revoke execute on function public.notify_blood_request() from public, anon, authenticated;
revoke execute on function public.notify_blood_request_fulfilled() from public, anon, authenticated;
revoke execute on function public.notify_claim_decided() from public, anon, authenticated;
revoke execute on function public.notify_claim_received() from public, anon, authenticated;
revoke execute on function public.notify_club_request_decided() from public, anon, authenticated;
revoke execute on function public.notify_dm_message() from public, anon, authenticated;
revoke execute on function public.notify_lostfound_match() from public, anon, authenticated;
revoke execute on function public.notify_new_announcement() from public, anon, authenticated;
revoke execute on function public.notify_new_event() from public, anon, authenticated;
revoke execute on function public.notify_report_status() from public, anon, authenticated;
revoke execute on function public.notify_ride_cancelled() from public, anon, authenticated;
revoke execute on function public.notify_ride_request_event() from public, anon, authenticated;
revoke execute on function public.notify_study_material() from public, anon, authenticated;
revoke execute on function public.push_on_notification() from public, anon, authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
revoke execute on function public.set_ride_expires_at() from public, anon, authenticated;

-- 8. Fix auth_rls_initplan warning on realtime.messages chat_topic_read
drop policy if exists "chat_topic_read" on realtime.messages;
create policy "chat_topic_read"
  on realtime.messages for select to authenticated
  using (
    case
      when realtime.topic() ~ '^chat:user:[0-9a-f-]{36}$'
        then (select auth.uid())::text = split_part(realtime.topic(), ':', 3)
      when realtime.topic() like 'chat:dm:%'
        then (select auth.uid())::text = any (array[split_part(realtime.topic(), ':', 3), split_part(realtime.topic(), ':', 4)])
      when realtime.topic() ~ '^chat:club:[0-9a-f-]{36}$'
        then public.club_is_member(split_part(realtime.topic(), ':', 3)::uuid)
      when realtime.topic() ~ '^chat:section:[0-9a-f-]{36}$'
        then public.study_is_member(split_part(realtime.topic(), ':', 3)::uuid)
      else false
    end
  );

-- 9. Guard anon SELECT policies against returning soft-deleted rows if anon SELECT is ever granted
drop policy if exists "announcements_anon_select" on public.announcements;
create policy "announcements_anon_select"
  on public.announcements for select to anon
  using (deleted_at is null);

drop policy if exists "events_anon_select" on public.events;
create policy "events_anon_select"
  on public.events for select to anon
  using (deleted_at is null);

-- 10. Fix pg_cron jobs: read sync_secret from app_config and raise pg_net timeout from 5s to 60s
select cron.unschedule('bubt-crawler-fast-cycle')
where exists (select 1 from cron.job where jobname = 'bubt-crawler-fast-cycle');

select cron.unschedule('bubt-crawler-faculty-daily')
where exists (select 1 from cron.job where jobname = 'bubt-crawler-faculty-daily');

select cron.schedule(
  'bubt-crawler-fast-cycle',
  '*/30 * * * *',
  $cron$
  select net.http_post(
    url := 'https://xhgpxvyqrufbbuivttmi.supabase.co/functions/v1/bubt-crawler?tier=fast',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', coalesce((select value from public.app_config where key = 'sync_secret'), '')
    ),
    body := '{"mode":"fast","source":"cron"}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cron$
);

select cron.schedule(
  'bubt-crawler-faculty-daily',
  '0 21 * * *',
  $cron$
  select net.http_post(
    url := 'https://xhgpxvyqrufbbuivttmi.supabase.co/functions/v1/bubt-crawler?tier=faculty',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', coalesce((select value from public.app_config where key = 'sync_secret'), '')
    ),
    body := '{"mode":"faculty","source":"cron"}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cron$
);
