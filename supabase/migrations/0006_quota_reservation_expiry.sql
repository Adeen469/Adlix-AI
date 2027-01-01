-- A reservation only holds quota while its request is in flight.
-- Anything still 'reserved'/'uncertain' after 10 minutes is a dead
-- request (settle/release never landed) and must not block the user.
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
    and created_at >= now() - interval '10 minutes';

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
    and created_at >= now() - interval '10 minutes';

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

-- Clear the stuck holds right away.
update public.quota_reservations
set status = 'released', settled_at = now()
where status in ('reserved', 'uncertain')
  and created_at < now() - interval '10 minutes';
