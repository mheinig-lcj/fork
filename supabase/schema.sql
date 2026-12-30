-- Fork database setup.
-- Paste this whole file into Supabase → SQL Editor → New query, then click Run.
-- It is safe to run more than once.

-- ============ Tables ============

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- Lets other families share THEIR cookbook with this one. Safe to hand out.
  share_code text not null unique default upper(substr(md5(random()::text), 1, 6)),
  created_by uuid references auth.users on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

-- Lets someone JOIN this household. Only members can see it.
create table if not exists public.household_invites (
  household_id uuid primary key references public.households on delete cascade,
  invite_code text not null unique default upper(substr(md5(random()::text), 1, 6))
);

create table if not exists public.members (
  household_id uuid not null references public.households on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  display_name text,
  role text not null default 'member' check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  title text not null,
  categories text[] not null default '{}',
  yield text not null default '',
  ingredients text[] not null default '{}',
  steps text[] not null default '{}',
  notes text not null default '',
  source jsonb not null default '{}'::jsonb,
  images text[] not null default '{}',
  created_by uuid references auth.users on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists recipes_household_idx on public.recipes (household_id);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  name text not null,
  date date,
  notes text not null default '',
  -- [{ "recipeId": "...", "scale": 2, "notes": "..." }]
  items jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists events_household_idx on public.events (household_id);

-- from_household shares its cookbook with to_household.
create table if not exists public.household_shares (
  from_household uuid not null references public.households on delete cascade,
  to_household uuid not null references public.households on delete cascade,
  include_notes boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (from_household, to_household),
  check (from_household <> to_household)
);

-- Signed-in users may use the tables; the security rules below decide which rows.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.households, public.household_invites, public.members,
  public.recipes, public.events, public.household_shares to authenticated;

-- ============ Helper functions ============

create or replace function public.is_member(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where household_id = hid and user_id = auth.uid());
$$;

create or replace function public.is_owner(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where household_id = hid and user_id = auth.uid() and role = 'owner');
$$;

-- Can the current user read this household's cookbook (and, if want_notes, its events)?
create or replace function public.can_read(hid uuid, want_notes boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select is_member(hid) or exists (
    select 1 from household_shares s
    join members m on m.household_id = s.to_household and m.user_id = auth.uid()
    where s.from_household = hid and (not want_notes or s.include_notes)
  );
$$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

drop trigger if exists recipes_touch on public.recipes;
create trigger recipes_touch before update on public.recipes for each row execute function public.touch_updated_at();
drop trigger if exists events_touch on public.events;
create trigger events_touch before update on public.events for each row execute function public.touch_updated_at();

-- ============ Row level security ============

alter table public.households enable row level security;
alter table public.household_invites enable row level security;
alter table public.members enable row level security;
alter table public.recipes enable row level security;
alter table public.events enable row level security;
alter table public.household_shares enable row level security;

drop policy if exists hh_read on public.households;
create policy hh_read on public.households for select using (can_read(id, false) or exists (
  select 1 from household_shares s where s.to_household = households.id and is_member(s.from_household)));
drop policy if exists hh_update on public.households;
create policy hh_update on public.households for update using (is_owner(id));

drop policy if exists inv_read on public.household_invites;
create policy inv_read on public.household_invites for select using (is_member(household_id));

drop policy if exists mem_read on public.members;
create policy mem_read on public.members for select using (is_member(household_id));
drop policy if exists mem_update_self on public.members;
create policy mem_update_self on public.members for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists mem_delete on public.members;
create policy mem_delete on public.members for delete using (user_id = auth.uid() or is_owner(household_id));

drop policy if exists rec_read on public.recipes;
create policy rec_read on public.recipes for select using (can_read(household_id, false));
drop policy if exists rec_insert on public.recipes;
create policy rec_insert on public.recipes for insert with check (is_member(household_id));
drop policy if exists rec_update on public.recipes;
create policy rec_update on public.recipes for update using (is_member(household_id)) with check (is_member(household_id));
drop policy if exists rec_delete on public.recipes;
create policy rec_delete on public.recipes for delete using (is_member(household_id));

drop policy if exists ev_read on public.events;
create policy ev_read on public.events for select using (can_read(household_id, true));
drop policy if exists ev_insert on public.events;
create policy ev_insert on public.events for insert with check (is_member(household_id));
drop policy if exists ev_update on public.events;
create policy ev_update on public.events for update using (is_member(household_id)) with check (is_member(household_id));
drop policy if exists ev_delete on public.events;
create policy ev_delete on public.events for delete using (is_member(household_id));

drop policy if exists sh_read on public.household_shares;
create policy sh_read on public.household_shares for select using (is_member(from_household) or is_member(to_household));
drop policy if exists sh_update on public.household_shares;
create policy sh_update on public.household_shares for update using (is_member(from_household));
drop policy if exists sh_delete on public.household_shares;
create policy sh_delete on public.household_shares for delete using (is_member(from_household) or is_member(to_household));

-- ============ Actions the app calls ============

-- Start a new family cookbook; the caller becomes its owner.
create or replace function public.create_household(hh_name text, my_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into households (name, created_by) values (hh_name, auth.uid()) returning id into hid;
  insert into household_invites (household_id) values (hid);
  insert into members (household_id, user_id, display_name, role) values (hid, auth.uid(), my_name, 'owner');
  return hid;
end; $$;

-- Join a family cookbook with its invite code.
create or replace function public.join_household(code text, my_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select household_id into hid from household_invites where invite_code = upper(trim(code));
  if hid is null then raise exception 'That invite code was not found'; end if;
  insert into members (household_id, user_id, display_name) values (hid, auth.uid(), my_name)
    on conflict (household_id, user_id) do update set display_name = excluded.display_name;
  return hid;
end; $$;

-- Make a new invite code (e.g. if an old one got passed around).
create or replace function public.new_invite_code(hid uuid)
returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not is_owner(hid) then raise exception 'Only the owner can do that'; end if;
  update household_invites set invite_code = upper(substr(md5(random()::text), 1, 6)) where household_id = hid returning invite_code into c;
  return c;
end; $$;

-- Share my cookbook with another family, using THEIR family code.
create or replace function public.share_with(hid uuid, their_code text, notes boolean)
returns text language plpgsql security definer set search_path = public as $$
declare other uuid; other_name text;
begin
  if not is_member(hid) then raise exception 'Not a member'; end if;
  select id, name into other, other_name from households where share_code = upper(trim(their_code));
  if other is null then raise exception 'That family code was not found'; end if;
  if other = hid then raise exception 'That is your own family code'; end if;
  insert into household_shares (from_household, to_household, include_notes) values (hid, other, notes)
    on conflict (from_household, to_household) do update set include_notes = excluded.include_notes;
  return other_name;
end; $$;

-- Anyone with a recipe's link (QR code) can read that one recipe. Nothing else is exposed.
create or replace function public.get_public_recipe(rid uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', r.id, 'title', r.title, 'categories', r.categories, 'yield', r.yield,
    'ingredients', r.ingredients, 'steps', r.steps, 'notes', r.notes,
    'source', r.source, 'images', r.images, 'household_name', h.name)
  from recipes r join households h on h.id = r.household_id where r.id = rid;
$$;

-- Storage used by card photos (MB), for the owner's gauge.
create or replace function public.photo_storage_mb()
returns numeric language sql stable security definer set search_path = public, storage as $$
  select round(coalesce(sum((metadata->>'size')::bigint), 0) / 1048576.0, 1)
  from storage.objects where bucket_id = 'cards';
$$;

-- Tiny call used by the keep-awake job so the free project doesn't pause.
create or replace function public.ping()
returns text language sql stable as $$ select 'ok'::text; $$;

revoke all on function public.create_household, public.join_household, public.new_invite_code, public.share_with, public.photo_storage_mb from public, anon;
grant execute on function public.create_household, public.join_household, public.new_invite_code, public.share_with, public.photo_storage_mb to authenticated;
grant execute on function public.get_public_recipe, public.ping to anon, authenticated;

-- ============ Card photo storage ============

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cards', 'cards', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152;

-- Photos live at cards/<household id>/<random id>.jpg. Only members can add or remove them.
drop policy if exists cards_insert on storage.objects;
create policy cards_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cards' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists cards_delete on storage.objects;
create policy cards_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cards' and public.is_member(((storage.foldername(name))[1])::uuid));


-- ===================================================================
-- Update 2 (contributors & approval) is included below so this file
-- always sets up the latest version.
-- ===================================================================
-- Fork update 2: Contributors and recipe approval.
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run more than once.
--
-- Roles in a family cookbook:
--   owner       — everything, plus managing people and codes
--   editor      — add, edit and delete any recipe or event; approve submissions
--   contributor — see the cookbook and add recipes; their recipes wait for approval,
--                 and they can only change their own recipes while those are waiting

-- ---------- Roles ----------
alter table public.members drop constraint if exists members_role_check;
update public.members set role = 'editor' where role = 'member';
alter table public.members alter column role set default 'editor';
alter table public.members add constraint members_role_check check (role in ('owner', 'editor', 'contributor'));

-- A second invite code that joins people as contributors.
alter table public.household_invites add column if not exists contributor_code text;
update public.household_invites set contributor_code = upper(substr(md5(random()::text), 1, 6)) where contributor_code is null;
alter table public.household_invites alter column contributor_code set default upper(substr(md5(random()::text), 1, 6));
alter table public.household_invites alter column contributor_code set not null;
create unique index if not exists household_invites_contributor_code_key on public.household_invites (contributor_code);

-- ---------- Recipe approval ----------
alter table public.recipes add column if not exists status text not null default 'approved';
alter table public.recipes drop constraint if exists recipes_status_check;
alter table public.recipes add constraint recipes_status_check check (status in ('approved', 'pending'));
alter table public.recipes add column if not exists approved_by uuid references auth.users on delete set null;

create or replace function public.can_edit(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where household_id = hid and user_id = auth.uid() and role in ('owner', 'editor'));
$$;

-- New recipes from contributors always start out waiting for approval.
create or replace function public.recipe_defaults()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    if not public.can_edit(new.household_id) then new.status := 'pending'; end if;
  else
    new.created_by := old.created_by;
    if not public.can_edit(new.household_id) then new.status := old.status; new.approved_by := old.approved_by; end if;
  end if;
  return new;
end; $$;
drop trigger if exists recipes_defaults on public.recipes;
create trigger recipes_defaults before insert or update on public.recipes for each row execute function public.recipe_defaults();

drop policy if exists rec_read on public.recipes;
create policy rec_read on public.recipes for select using (
  (status = 'approved' and can_read(household_id, false))
  or (is_member(household_id) and (can_edit(household_id) or created_by = auth.uid())));
drop policy if exists rec_insert on public.recipes;
create policy rec_insert on public.recipes for insert with check (is_member(household_id));
drop policy if exists rec_update on public.recipes;
create policy rec_update on public.recipes for update
  using (can_edit(household_id) or (created_by = auth.uid() and status = 'pending' and is_member(household_id)))
  with check (is_member(household_id));
drop policy if exists rec_delete on public.recipes;
create policy rec_delete on public.recipes for delete
  using (can_edit(household_id) or (created_by = auth.uid() and status = 'pending' and is_member(household_id)));

-- Events: everyone in the family can see them; only editors and the owner change them.
drop policy if exists ev_insert on public.events;
create policy ev_insert on public.events for insert with check (can_edit(household_id));
drop policy if exists ev_update on public.events;
create policy ev_update on public.events for update using (can_edit(household_id)) with check (can_edit(household_id));
drop policy if exists ev_delete on public.events;
create policy ev_delete on public.events for delete using (can_edit(household_id));

-- Sharing with other families: editors and the owner only.
drop policy if exists sh_update on public.household_shares;
create policy sh_update on public.household_shares for update using (can_edit(from_household));
drop policy if exists sh_delete on public.household_shares;
create policy sh_delete on public.household_shares for delete using (can_edit(from_household) or can_edit(to_household));

-- Photos: contributors can add photos, but only remove their own.
drop policy if exists cards_delete on storage.objects;
create policy cards_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cards' and (public.can_edit(((storage.foldername(name))[1])::uuid)
    or (owner_id = auth.uid()::text and public.is_member(((storage.foldername(name))[1])::uuid))));

-- ---------- Actions ----------
create or replace function public.join_household(code text, my_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid; new_role text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select household_id, 'editor' into hid, new_role from household_invites where invite_code = upper(trim(code));
  if hid is null then
    select household_id, 'contributor' into hid, new_role from household_invites where contributor_code = upper(trim(code));
  end if;
  if hid is null then raise exception 'That invite code was not found'; end if;
  insert into members (household_id, user_id, display_name, role) values (hid, auth.uid(), my_name, new_role)
    on conflict (household_id, user_id) do update set display_name = excluded.display_name;
  return hid;
end; $$;

drop function if exists public.new_invite_code(uuid);
create or replace function public.new_invite_code(hid uuid, which text default 'editor')
returns text language plpgsql security definer set search_path = public as $$
declare c text := upper(substr(md5(random()::text), 1, 6));
begin
  if not is_owner(hid) then raise exception 'Only the owner can do that'; end if;
  if which = 'contributor' then update household_invites set contributor_code = c where household_id = hid;
  else update household_invites set invite_code = c where household_id = hid; end if;
  return c;
end; $$;

create or replace function public.set_member_role(hid uuid, uid uuid, new_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner(hid) then raise exception 'Only the owner can change roles'; end if;
  if new_role not in ('editor', 'contributor') then raise exception 'Unknown role'; end if;
  if uid = auth.uid() then raise exception 'You can’t change your own role'; end if;
  update members set role = new_role where household_id = hid and user_id = uid and role <> 'owner';
end; $$;

create or replace function public.share_with(hid uuid, their_code text, notes boolean)
returns text language plpgsql security definer set search_path = public as $$
declare other uuid; other_name text;
begin
  if not can_edit(hid) then raise exception 'Only editors can share the cookbook'; end if;
  select id, name into other, other_name from households where share_code = upper(trim(their_code));
  if other is null then raise exception 'That family code was not found'; end if;
  if other = hid then raise exception 'That is your own family code'; end if;
  insert into household_shares (from_household, to_household, include_notes) values (hid, other, notes)
    on conflict (from_household, to_household) do update set include_notes = excluded.include_notes;
  return other_name;
end; $$;

-- QR links only ever show approved recipes.
create or replace function public.get_public_recipe(rid uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', r.id, 'title', r.title, 'categories', r.categories, 'yield', r.yield,
    'ingredients', r.ingredients, 'steps', r.steps, 'notes', r.notes,
    'source', r.source, 'images', r.images, 'household_name', h.name)
  from recipes r join households h on h.id = r.household_id where r.id = rid and r.status = 'approved';
$$;

revoke all on function public.new_invite_code(uuid, text), public.set_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.new_invite_code(uuid, text), public.set_member_role(uuid, uuid, text), public.join_household(text, text), public.share_with(uuid, text, boolean) to authenticated;


-- ===================================================================
-- Update 3 (menus)
-- ===================================================================
-- Fork update 3: Menus.
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run more than once.

-- The owner decides whether the whole-cookbook menu has a public link (off until turned on).
alter table public.households add column if not exists menu_public boolean not null default false;

-- Whole-cookbook menu for anyone with the link, only when the owner has turned it on.
-- Shows approved recipes only: name, categories and yield.
create or replace function public.get_public_menu(hid uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'name', h.name,
    'recipes', coalesce((
      select json_agg(json_build_object('id', r.id, 'title', r.title, 'categories', r.categories, 'yield', r.yield) order by r.title)
      from recipes r where r.household_id = h.id and r.status = 'approved'), '[]'::json))
  from households h where h.id = hid and h.menu_public;
$$;

-- Menu card for one event, for anyone with the link. Dish names only; never the event's notes.
create or replace function public.get_public_event_menu(eid uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'name', e.name, 'date', e.date, 'household_name', h.name,
    'recipes', coalesce((
      select json_agg(json_build_object('id', r.id, 'title', r.title, 'categories', r.categories, 'yield', r.yield) order by i.n)
      from jsonb_array_elements(e.items) with ordinality as i(item, n)
      join recipes r on r.id::text = i.item->>'recipeId' and r.status = 'approved'), '[]'::json))
  from events e join households h on h.id = e.household_id where e.id = eid;
$$;

grant execute on function public.get_public_menu(uuid), public.get_public_event_menu(uuid) to anon, authenticated;


-- ===================================================================
-- Update 4 (card-reader usage)
-- ===================================================================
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
