-- Scope job poster resume reads strictly to the exact resume_url submitted to their job.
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
          and a.resume_url = objects.name
          and j.posted_by = (select auth.uid())
      )
    )
  );
