-- Allow authenticated users to insert their own profile row if triggered manually or pre-existing auth user
drop policy if exists "Users insert own profile" on public.profiles;
create policy "Users insert own profile"
  on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
