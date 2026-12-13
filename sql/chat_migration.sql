-- Staff chat: one shared team room + private one-to-one messages. History is kept.

-- ---------- messages ----------
create table if not exists public.chat_messages (
  id           bigint generated always as identity primary key,
  room         text        not null,                       -- 'group' or 'dm:<smaller user id>:<larger user id>'
  sender_id    uuid        not null default auth.uid(),
  sender_name  text        not null,
  recipient_id uuid,                                       -- null for the team room
  body         text        not null check (char_length(btrim(body)) between 1 and 2000),
  created_at   timestamptz not null default now()
);
create index if not exists chat_messages_room_created_idx on public.chat_messages (room, created_at desc);
create index if not exists chat_messages_recipient_idx    on public.chat_messages (recipient_id, created_at desc);

alter table public.chat_messages enable row level security;

drop policy if exists chat_messages_read on public.chat_messages;
create policy chat_messages_read on public.chat_messages
  for select to authenticated
  using (room = 'group' or sender_id = auth.uid() or recipient_id = auth.uid());

drop policy if exists chat_messages_send on public.chat_messages;
create policy chat_messages_send on public.chat_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (
      (room = 'group' and recipient_id is null)
      or (recipient_id is not null
          and room = 'dm:' || least(auth.uid()::text, recipient_id::text) || ':' || greatest(auth.uid()::text, recipient_id::text))
    )
  );
-- no update / delete policy: nobody can edit or remove history from the app

-- ---------- who has read what (drives the unread numbers) ----------
create table if not exists public.chat_reads (
  user_id      uuid        not null default auth.uid(),
  room         text        not null,
  last_read_at timestamptz not null default now(),
  primary key (user_id, room)
);
alter table public.chat_reads enable row level security;

drop policy if exists chat_reads_own on public.chat_reads;
create policy chat_reads_own on public.chat_reads
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ---------- permissions ----------
revoke all on public.chat_messages from anon;
revoke all on public.chat_reads    from anon;
grant select, insert         on public.chat_messages to authenticated;
grant select, insert, update on public.chat_reads    to authenticated;

-- ---------- list of colleagues (user_profiles only lets people see their own row) ----------
create or replace function public.chat_directory()
returns table (user_id uuid, name text, role text)
language sql stable security definer set search_path = public as $$
  select up.id,
         coalesce(nullif(btrim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), up.email),
         up.role
  from public.user_profiles up
  left join public.employees e on e.employee_id = up.employee_id
  order by 2;
$$;
revoke all on function public.chat_directory() from public, anon;
grant execute on function public.chat_directory() to authenticated;

-- ---------- unread count per room ----------
create or replace function public.chat_unread()
returns table (room text, unread bigint)
language sql stable security invoker set search_path = public as $$
  select m.room, count(*)
  from public.chat_messages m
  left join public.chat_reads r on r.user_id = auth.uid() and r.room = m.room
  where m.sender_id <> auth.uid()
    and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
  group by m.room;
$$;
revoke all on function public.chat_unread() from public, anon;
grant execute on function public.chat_unread() to authenticated;

-- ---------- live updates ----------
do $$
begin
  alter publication supabase_realtime add table public.chat_messages;
exception when duplicate_object then null;
end $$;
