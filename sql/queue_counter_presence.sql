-- TV display: which counters are open (heartbeat written by Shared-queue-bar.js every 30 s)
create table if not exists public.queue_counter_presence (
  counter   text primary key,
  stage     text not null check (stage in ('billing','dispensing')),
  last_seen timestamptz not null default now()
);

alter table public.queue_counter_presence enable row level security;

drop policy if exists queue_counter_presence_staff_all on public.queue_counter_presence;
create policy queue_counter_presence_staff_all on public.queue_counter_presence
  for all to authenticated using (true) with check (true);

drop policy if exists queue_counter_presence_tv_read on public.queue_counter_presence;
create policy queue_counter_presence_tv_read on public.queue_counter_presence
  for select to anon using (true);

grant select on public.queue_counter_presence to anon;
grant select, insert, update, delete on public.queue_counter_presence to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.queue_counter_presence;
exception when duplicate_object then null;
end $$;
