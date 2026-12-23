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
