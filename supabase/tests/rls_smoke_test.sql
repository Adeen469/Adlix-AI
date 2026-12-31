-- Adlix Authorization & RLS Isolation Verification Script
-- Run against local/staging Supabase with pgTAP or psql to assert fail-closed boundaries.

begin;

-- Verify RLS is enabled on all sensitive tables
do $$
declare
  tbl text;
  missing text[] := '{}';
begin
  foreach tbl in array array[
    'profiles', 'folders', 'conversations', 'messages',
    'canvas_documents', 'memories', 'shared_chats',
    'attachments', 'quota_reservations', 'usage_events',
    'guest_daily_usage', 'provider_daily_usage'
  ]
  loop
    if not exists (
      select 1 from pg_tables t
      join pg_class c on c.relname = t.tablename
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = t.schemaname
      where t.schemaname = 'public' and t.tablename = tbl and c.relrowsecurity = true
    ) then
      missing := array_append(missing, tbl);
    end if;
  end loop;

  if array_length(missing, 1) > 0 then
    raise exception 'RLS not enabled on: %', array_to_string(missing, ', ');
  end if;
end $$;

-- Verify anon role cannot execute privileged quota RPCs
do $$
begin
  if has_function_privilege('anon', 'public.reserve_user_quota(uuid, text, bigint)', 'EXECUTE') then
    raise exception 'anon must NOT have EXECUTE on reserve_user_quota';
  end if;
  if has_function_privilege('authenticated', 'public.reserve_user_quota(uuid, text, bigint)', 'EXECUTE') then
    raise exception 'authenticated must NOT have EXECUTE on reserve_user_quota';
  end if;
  if has_function_privilege('anon', 'public.reserve_guest_message(bytea, text)', 'EXECUTE') then
    raise exception 'anon must NOT have EXECUTE on reserve_guest_message';
  end if;
end $$;

rollback;
