-- Dakik (دقيق) — cloud database setup for Supabase.
-- Run once: Supabase dashboard → SQL Editor → New query → paste everything → Run.

-- 1) Every record of the app is one row (contracts, cars, moves, settings, exchange rates…).
create table if not exists public.records (
  id          text primary key,
  coll        text not null,
  data        jsonb not null,
  deleted     boolean not null default false,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);
create index if not exists records_coll_idx on public.records (coll);

create or replace function public.touch_record() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records for each row execute function public.touch_record();

-- 2) Only members can see or change the data.
create table if not exists public.members (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  role     text not null default 'editor',
  added_at timestamptz not null default now()
);

alter table public.records enable row level security;
alter table public.members enable row level security;

-- Signed-in users reach the tables through the Data API; the policies below still decide what each one sees.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.records to authenticated;
grant select on public.members to authenticated;
grant execute on function public.is_member() to authenticated;

create or replace function public.is_member() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid())
$$;

drop policy if exists "members read own row" on public.members;
create policy "members read own row" on public.members for select to authenticated using (user_id = auth.uid());

drop policy if exists "members use records" on public.records;
create policy "members use records" on public.records for all to authenticated
  using (public.is_member()) with check (public.is_member());

-- 3) Live updates between devices.
do $$ begin
  alter publication supabase_realtime add table public.records;
exception when duplicate_object then null; end $$;

-- 4) Give access to the users you created (Authentication → Users → Add user).
--    Put their emails here and run this part again whenever you add someone.
insert into public.members (user_id)
select id from auth.users where email in ('owner@example.com', 'accountant@example.com')
on conflict do nothing;
