-- Fork update 4: card-reader usage and monthly limits.
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run more than once.

-- One row each time the card reader runs. Only the card reader (with the service key)
-- writes here; people see counts through the functions below.
create table if not exists public.reader_usage (
  id bigint generated always as identity primary key,
  household_id uuid references public.households on delete cascade,
  user_id uuid references auth.users on delete set null,
  kind text not null check (kind in ('card', 'link')),
  used_claude boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists reader_usage_household_month on public.reader_usage (household_id, created_at);
alter table public.reader_usage enable row level security;

-- Optional monthly limit on Claude reads per cookbook (empty = no limit).
alter table public.households add column if not exists reader_limit integer check (reader_limit is null or reader_limit >= 0);

-- Fork's administrator: the person who pays for the card reader. The first run makes the
-- creator of the first cookbook the administrator (you can change this in Table Editor).
create table if not exists public.app_admins (user_id uuid primary key references auth.users on delete cascade);
alter table public.app_admins enable row level security;
insert into public.app_admins (user_id)
  select created_by from public.households where created_by is not null order by created_at limit 1
  on conflict do nothing;

create or replace function public.is_app_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_admins where user_id = auth.uid());
$$;

-- Months follow Central time.
create or replace function public.reader_month_start()
returns timestamptz language sql stable as $$
  select date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago';
$$;

-- Claude reads this month for one cookbook (used by the card reader before calling Claude).
create or replace function public.reader_month_count(hid uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::int from reader_usage where household_id = hid and used_claude and created_at >= reader_month_start();
$$;

-- This month's numbers for a cookbook you're in.
create or replace function public.reader_usage_for(hid uuid)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_member(hid) or is_app_admin()) then raise exception 'Not a member'; end if;
  return (
    select json_build_object(
      'cards', count(*) filter (where u.kind = 'card' and u.used_claude),
      'links', count(*) filter (where u.kind = 'link'),
      'linksClaude', count(*) filter (where u.kind = 'link' and u.used_claude),
      'limit', (select reader_limit from households where id = hid))
    from reader_usage u where u.household_id = hid and u.created_at >= reader_month_start());
end; $$;

-- Every cookbook's numbers this month and last, for the administrator.
create or replace function public.reader_usage_all()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not is_app_admin() then raise exception 'Only the Fork administrator can see this'; end if;
  return coalesce((
    select json_agg(x order by x.month_claude desc, x.name)
    from (
      select h.id, h.name, h.reader_limit as "limit",
        (select count(*) from reader_usage u where u.household_id = h.id and u.used_claude and u.created_at >= reader_month_start()) as month_claude,
        (select count(*) from reader_usage u where u.household_id = h.id and u.kind = 'card' and u.created_at >= reader_month_start()) as month_cards,
        (select count(*) from reader_usage u where u.household_id = h.id and u.used_claude
           and u.created_at >= reader_month_start() - interval '1 month' and u.created_at < reader_month_start()) as last_month_claude,
        (select count(*) from reader_usage u where u.household_id = h.id and u.used_claude) as all_time_claude
      from households h) x), '[]'::json);
end; $$;

create or replace function public.set_reader_limit(hid uuid, lim integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_app_admin() then raise exception 'Only the Fork administrator can set limits'; end if;
  update households set reader_limit = case when lim is null or lim < 0 then null else lim end where id = hid;
end; $$;

revoke all on function public.reader_month_count(uuid) from public, anon, authenticated;
grant execute on function public.reader_month_count(uuid) to service_role;
revoke all on function public.reader_usage_for(uuid), public.reader_usage_all(), public.set_reader_limit(uuid, integer), public.is_app_admin() from public, anon;
grant execute on function public.reader_usage_for(uuid), public.reader_usage_all(), public.set_reader_limit(uuid, integer), public.is_app_admin() to authenticated;
