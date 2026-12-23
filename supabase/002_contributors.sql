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
