-- Own-auth users live in adlix_users, not auth.users.
-- Point every user foreign key at adlix_users so quota, chats and
-- profiles work for email/Google sign-in. Safe to re-run.
do $$
declare
  r record;
begin
  for r in
    select con.conname, rel.relname as table_name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    join pg_class frel on frel.oid = con.confrelid
    join pg_namespace fnsp on fnsp.oid = frel.relnamespace
    where con.contype = 'f'
      and nsp.nspname = 'public'
      and fnsp.nspname = 'auth'
      and frel.relname = 'users'
  loop
    execute format('alter table public.%I drop constraint %I', r.table_name, r.conname);
  end loop;
end $$;


-- Remove orphan rows from the old Supabase-Auth era (their users are gone).
delete from public.profiles where id not in (select id from public.adlix_users);
delete from public.folders where user_id not in (select id from public.adlix_users);
delete from public.conversations where user_id not in (select id from public.adlix_users);
delete from public.messages where user_id not in (select id from public.adlix_users);
delete from public.canvas_documents where user_id not in (select id from public.adlix_users);
delete from public.memories where user_id not in (select id from public.adlix_users);
delete from public.shared_chats where user_id not in (select id from public.adlix_users);
delete from public.attachments where user_id not in (select id from public.adlix_users);
delete from public.quota_reservations where user_id is not null and user_id not in (select id from public.adlix_users);
delete from public.usage_events where user_id is not null and user_id not in (select id from public.adlix_users);

alter table public.profiles
  add constraint profiles_id_adlix_fk
  foreign key (id) references public.adlix_users(id) on delete cascade;
alter table public.folders
  add constraint folders_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.conversations
  add constraint conversations_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.messages
  add constraint messages_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.canvas_documents
  add constraint canvas_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.memories
  add constraint memories_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.shared_chats
  add constraint shared_chats_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.attachments
  add constraint attachments_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.quota_reservations
  add constraint quota_reservations_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
alter table public.usage_events
  add constraint usage_events_user_adlix_fk
  foreign key (user_id) references public.adlix_users(id) on delete cascade;
