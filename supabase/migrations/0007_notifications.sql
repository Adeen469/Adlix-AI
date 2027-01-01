-- Sign-in alert email preference (Settings > Notifications)
alter table public.adlix_users
  add column if not exists signin_alerts boolean not null default true;
