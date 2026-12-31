-- Adlix Private Storage Bucket, Storage RLS & Atomic Quota RPCs
-- Revision 2.0

-- 1. Create private bucket for chat attachments (20MB cap)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-attachments',
  'chat-attachments',
  false,
  20971520,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/json'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = 20971520,
  allowed_mime_types = excluded.allowed_mime_types;

-- Storage RLS policies on storage.objects
drop policy if exists "Users upload own conversation attachments" on storage.objects;
create policy "Users upload own conversation attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[2]
        and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users read own conversation attachments" on storage.objects;
create policy "Users read own conversation attachments"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[2]
        and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users delete own conversation attachments" on storage.objects;
create policy "Users delete own conversation attachments"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'chat-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- 2. Atomic Quota RPCs (callable strictly by service_role)

create or replace function public.get_usage_summary(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit bigint;
  v_window_seconds integer;
  v_used bigint := 0;
  v_reserved bigint := 0;
  v_oldest_event timestamptz;
begin
  select token_limit, window_seconds
    into v_limit, v_window_seconds
  from public.quota_policies
  where plan = 'free';

  v_limit := coalesce(v_limit, 25000);
  v_window_seconds := coalesce(v_window_seconds, 18000);

  select coalesce(sum(total_tokens), 0), min(created_at)
    into v_used, v_oldest_event
  from public.usage_events
  where user_id = p_user_id
    and created_at >= now() - make_interval(secs => v_window_seconds);

  select coalesce(sum(reserved_tokens), 0)
    into v_reserved
  from public.quota_reservations
  where user_id = p_user_id
    and status in ('reserved', 'uncertain')
    and created_at >= now() - make_interval(secs => v_window_seconds);

  return jsonb_build_object(
    'plan', 'free',
    'limit', v_limit,
    'used', v_used,
    'reserved', v_reserved,
    'remaining', greatest(0, v_limit - v_used - v_reserved),
    'windowEndsAt', coalesce(v_oldest_event + make_interval(secs => v_window_seconds), now() + make_interval(secs => v_window_seconds))
  );
end;
$$;

create or replace function public.reserve_user_quota(
  p_user_id uuid,
  p_request_id text,
  p_estimated_tokens bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing public.quota_reservations%rowtype;
  v_limit bigint;
  v_window_seconds integer;
  v_used bigint := 0;
  v_reserved bigint := 0;
  v_remaining bigint := 0;
  v_res_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_user_id::text));

  -- Idempotency check
  select * into v_existing
  from public.quota_reservations
  where user_id = p_user_id and request_id = p_request_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status in ('reserved', 'settled'),
      'idempotent', true,
      'reservationId', v_existing.id,
      'status', v_existing.status
    );
  end if;

  select token_limit, window_seconds
    into v_limit, v_window_seconds
  from public.quota_policies
  where plan = 'free';

  v_limit := coalesce(v_limit, 25000);
  v_window_seconds := coalesce(v_window_seconds, 18000);

  select coalesce(sum(total_tokens), 0)
    into v_used
  from public.usage_events
  where user_id = p_user_id
    and created_at >= now() - make_interval(secs => v_window_seconds);

  select coalesce(sum(reserved_tokens), 0)
    into v_reserved
  from public.quota_reservations
  where user_id = p_user_id
    and status in ('reserved', 'uncertain')
    and created_at >= now() - make_interval(secs => v_window_seconds);

  v_remaining := greatest(0, v_limit - v_used - v_reserved);

  if v_remaining < p_estimated_tokens or v_remaining <= 0 then
    return jsonb_build_object(
      'allowed', false,
      'remaining', v_remaining,
      'limit', v_limit
    );
  end if;

  insert into public.quota_reservations (user_id, request_id, reserved_tokens, status)
  values (p_user_id, p_request_id, p_estimated_tokens, 'reserved')
  returning id into v_res_id;

  return jsonb_build_object(
    'allowed', true,
    'idempotent', false,
    'reservationId', v_res_id,
    'remaining', greatest(0, v_remaining - p_estimated_tokens),
    'limit', v_limit
  );
end;
$$;

create or replace function public.settle_user_quota(
  p_reservation_id uuid,
  p_provider text,
  p_model_id text,
  p_input_tokens bigint,
  p_output_tokens bigint,
  p_other_tokens bigint,
  p_is_estimated boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.quota_reservations%rowtype;
begin
  select * into v_res
  from public.quota_reservations
  where id = p_reservation_id
  for update;

  if not found or v_res.status = 'settled' then
    return;
  end if;

  update public.quota_reservations
  set status = 'settled', settled_at = now()
  where id = p_reservation_id;

  insert into public.usage_events (
    reservation_id, user_id, provider, model_id, request_id,
    input_tokens, output_tokens, other_billable_tokens, is_estimated
  ) values (
    p_reservation_id, v_res.user_id, p_provider, p_model_id, v_res.request_id,
    greatest(0, p_input_tokens), greatest(0, p_output_tokens), greatest(0, p_other_tokens), p_is_estimated
  )
  on conflict (provider, request_id) do nothing;
end;
$$;

create or replace function public.release_user_quota(
  p_reservation_id uuid,
  p_status text default 'released'
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_status not in ('released', 'uncertain') then
    p_status := 'released';
  end if;

  update public.quota_reservations
  set status = p_status, settled_at = now()
  where id = p_reservation_id and status = 'reserved';
end;
$$;

create or replace function public.reserve_guest_message(
  p_ip_hash bytea,
  p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_limit integer;
  v_existing public.quota_reservations%rowtype;
  v_row public.guest_daily_usage%rowtype;
  v_res_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(encode(p_ip_hash, 'hex')));

  select * into v_existing
  from public.quota_reservations
  where guest_ip_hash = p_ip_hash and request_id = p_request_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status in ('reserved', 'settled'),
      'idempotent', true,
      'reservationId', v_existing.id
    );
  end if;

  select daily_message_limit into v_limit
  from public.quota_policies where plan = 'guest';
  v_limit := coalesce(v_limit, 5);

  insert into public.guest_daily_usage (ip_hash, usage_date, used_messages, reserved_messages)
  values (p_ip_hash, v_today, 0, 0)
  on conflict (ip_hash, usage_date) do nothing;

  select * into v_row
  from public.guest_daily_usage
  where ip_hash = p_ip_hash and usage_date = v_today
  for update;

  if (v_row.used_messages + v_row.reserved_messages) >= v_limit then
    return jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'limit', v_limit
    );
  end if;

  update public.guest_daily_usage
  set reserved_messages = reserved_messages + 1, updated_at = now()
  where ip_hash = p_ip_hash and usage_date = v_today;

  insert into public.quota_reservations (guest_ip_hash, request_id, reserved_tokens, status)
  values (p_ip_hash, p_request_id, 1, 'reserved')
  returning id into v_res_id;

  return jsonb_build_object(
    'allowed', true,
    'idempotent', false,
    'reservationId', v_res_id,
    'remaining', greatest(0, v_limit - v_row.used_messages - v_row.reserved_messages - 1),
    'limit', v_limit
  );
end;
$$;

create or replace function public.settle_guest_message(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.quota_reservations%rowtype;
  v_today date;
begin
  select * into v_res from public.quota_reservations where id = p_reservation_id for update;
  if not found or v_res.status = 'settled' or v_res.guest_ip_hash is null then
    return;
  end if;

  v_today := (v_res.created_at at time zone 'utc')::date;
  update public.quota_reservations set status = 'settled', settled_at = now() where id = p_reservation_id;
  update public.guest_daily_usage
  set reserved_messages = greatest(0, reserved_messages - 1),
      used_messages = used_messages + 1,
      updated_at = now()
  where ip_hash = v_res.guest_ip_hash and usage_date = v_today;
end;
$$;

create or replace function public.release_guest_message(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.quota_reservations%rowtype;
  v_today date;
begin
  select * into v_res from public.quota_reservations where id = p_reservation_id for update;
  if not found or v_res.status <> 'reserved' or v_res.guest_ip_hash is null then
    return;
  end if;

  v_today := (v_res.created_at at time zone 'utc')::date;
  update public.quota_reservations set status = 'released', settled_at = now() where id = p_reservation_id;
  update public.guest_daily_usage
  set reserved_messages = greatest(0, reserved_messages - 1),
      updated_at = now()
  where ip_hash = v_res.guest_ip_hash and usage_date = v_today;
end;
$$;

-- Restrict RPC execution strictly to service_role
revoke all on function public.get_usage_summary(uuid) from public, anon, authenticated;
revoke all on function public.reserve_user_quota(uuid, text, bigint) from public, anon, authenticated;
revoke all on function public.settle_user_quota(uuid, text, text, bigint, bigint, bigint, boolean) from public, anon, authenticated;
revoke all on function public.release_user_quota(uuid, text) from public, anon, authenticated;
revoke all on function public.reserve_guest_message(bytea, text) from public, anon, authenticated;
revoke all on function public.settle_guest_message(uuid) from public, anon, authenticated;
revoke all on function public.release_guest_message(uuid) from public, anon, authenticated;

grant execute on function public.get_usage_summary(uuid) to service_role;
grant execute on function public.reserve_user_quota(uuid, text, bigint) to service_role;
grant execute on function public.settle_user_quota(uuid, text, text, bigint, bigint, bigint, boolean) to service_role;
grant execute on function public.release_user_quota(uuid, text) to service_role;
grant execute on function public.reserve_guest_message(bytea, text) to service_role;
grant execute on function public.settle_guest_message(uuid) to service_role;
grant execute on function public.release_guest_message(uuid) to service_role;
