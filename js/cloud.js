// Family sync through Supabase. Same shapes as local.js so the screens don't care.

import { SUPABASE_URL, SUPABASE_KEY } from './config.js?v=0.9.0';

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY && window.supabase);
export let sb = null;
export const session = { user: null, household: null, member: null, members: [], households: [], incoming: [] };

const BUCKET = 'cards';

function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

// ---------- Session ----------
export async function init() {
  if (!configured) return session;
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const { data } = await sb.auth.getSession();
  session.user = data.session?.user || null;
  if (session.user) await loadHousehold();
  return session;
}

async function loadHousehold() {
  // Cookbooks you own first, then ones you edit, then ones you contribute to (oldest first within each).
  const RANK = { owner: 0, editor: 1, member: 1, contributor: 2 };
  const rows = check(await sb.from('members').select('household_id, display_name, role, households(id, name, share_code, menu_public)').eq('user_id', session.user.id).order('created_at'))
    .sort((a, b) => (RANK[a.role] ?? 3) - (RANK[b.role] ?? 3));
  const pick = rows.find(r => r.household_id === localStorage.getItem('fork.household')) || rows[0];
  session.member = pick || null;
  session.household = pick ? pick.households : null;
  session.households = rows.map(r => ({ id: r.household_id, name: r.households?.name, role: r.role }));
  session.members = pick
    ? check(await sb.from('members').select('user_id, display_name, role').eq('household_id', pick.household_id).order('created_at'))
    : [];
  session.isAdmin = await sb.rpc('is_app_admin').then(r => !r.error && r.data === true, () => false);
  session.incoming = pick
    ? check(await sb.from('household_shares').select('from_household').eq('to_household', pick.household_id)).map(s => s.from_household)
    : [];
  return session;
}

export async function signUp(email, password, name) {
  const data = check(await sb.auth.signUp({ email, password, options: { data: { name } } }));
  if (!data.session) throw new Error('Account created, but sign-in needs email confirmation. In Supabase, turn off “Confirm email” under Authentication → Sign In / Providers → Email.');
  session.user = data.user;
  await loadHousehold();
}

export async function signIn(email, password) {
  const data = check(await sb.auth.signInWithPassword({ email, password }));
  session.user = data.user;
  await loadHousehold();
}

export async function signOut() {
  await sb.auth.signOut();
  session.user = session.household = session.member = null;
}

// ---------- Menus ----------
const anonClient = () => sb || window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
export async function getPublicMenu(hid) {
  const { data, error } = await anonClient().rpc('get_public_menu', { hid });
  return error ? null : data;
}
export async function getPublicEventMenu(eid) {
  const { data, error } = await anonClient().rpc('get_public_event_menu', { eid });
  return error ? null : data;
}
export async function renameHousehold(name) {
  check(await sb.from('households').update({ name }).eq('id', session.household.id));
  session.household.name = name;
  const mine = session.households.find(x => x.id === session.household.id);
  if (mine) mine.name = name;
}
export async function setMenuPublic(on) {
  check(await sb.from('households').update({ menu_public: on }).eq('id', session.household.id));
  session.household.menu_public = on;
}

export const canEdit = () => ['owner', 'editor'].includes(session.member?.role);
export const isOwner = () => session.member?.role === 'owner';
export const memberName = uid => session.members.find(m => m.user_id === uid)?.display_name || '';
export async function switchHousehold(id) {
  localStorage.setItem('fork.household', id);
  await loadHousehold();
}

export const myName = () => session.member?.display_name || session.user?.user_metadata?.name || '';

export async function createHousehold(name) {
  const id = check(await sb.rpc('create_household', { hh_name: name, my_name: myName() }));
  localStorage.setItem('fork.household', id);
  await loadHousehold();
}

export async function joinHousehold(code) {
  const id = check(await sb.rpc('join_household', { code, my_name: myName() }));
  localStorage.setItem('fork.household', id);
  await loadHousehold();
}

// ---------- Family admin ----------
export async function familyInfo() {
  const hid = session.household.id;
  const [members, invite, shares] = await Promise.all([
    sb.from('members').select('user_id, display_name, role').eq('household_id', hid).order('created_at').then(check),
    sb.from('household_invites').select('invite_code, contributor_code').eq('household_id', hid).maybeSingle().then(check),
    sb.from('household_shares').select('from_household, to_household, include_notes, from:households!household_shares_from_household_fkey(name), to:households!household_shares_to_household_fkey(name)').then(check),
  ]);
  return {
    members,
    inviteCode: invite?.invite_code || '',
    contributorCode: invite?.contributor_code || '',
    shareCode: session.household.share_code,
    outgoing: shares.filter(s => s.from_household === hid),
    incoming: shares.filter(s => s.to_household === hid),
  };
}

export const newInviteCode = (which = 'editor') => sb.rpc('new_invite_code', { hid: session.household.id, which }).then(check);
export async function setMemberRole(uid, role) {
  check(await sb.rpc('set_member_role', { hid: session.household.id, uid, new_role: role }));
  await loadHousehold();
}
export async function approveRecipe(id) {
  check(await sb.from('recipes').update({ status: 'approved', approved_by: session.user.id }).eq('id', id));
}
export const shareWith = (code, notes) => sb.rpc('share_with', { hid: session.household.id, their_code: code, notes }).then(check);
export const setShareNotes = (to, notes) => sb.from('household_shares').update({ include_notes: notes }).eq('from_household', session.household.id).eq('to_household', to).then(check);
export const removeShare = (from, to) => sb.from('household_shares').delete().eq('from_household', from).eq('to_household', to).then(check);
export const photoStorageMb = () => sb.rpc('photo_storage_mb').then(check);

// ---------- Mapping ----------
const toRecipe = row => row && ({
  id: row.id, title: row.title, categories: row.categories || [], yield: row.yield || '',
  ingredients: row.ingredients || [], steps: row.steps || [], notes: row.notes || '',
  source: row.source || {}, images: row.images || [],
  householdId: row.household_id, householdName: row.households?.name,
  shared: row.household_id !== session.household?.id,
  status: row.status || 'approved', createdBy: row.created_by,
  createdAt: row.created_at, updatedAt: row.updated_at,
});
const toEvent = row => row && ({
  id: row.id, name: row.name, date: row.date || '', notes: row.notes || '', items: row.items || [],
  householdId: row.household_id, createdAt: row.created_at, updatedAt: row.updated_at,
});

// ---------- Photos ----------
async function uploadImages(images) {
  const out = [];
  for (const src of images || []) {
    if (!src.startsWith('data:')) { out.push(src); continue; }
    const blob = await (await fetch(src)).blob();
    const path = `${session.household.id}/${crypto.randomUUID()}.jpg`;
    check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
    out.push(sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
  }
  return out;
}

function ownPhotoPaths(images) {
  const marker = `/storage/v1/object/public/${BUCKET}/${session.household.id}/`;
  return (images || []).filter(u => u.includes(marker)).map(u => u.split(`/public/${BUCKET}/`)[1]);
}

// ---------- Recipes ----------
export async function listRecipes() {
  const rows = check(await sb.from('recipes').select('*').eq('household_id', session.household.id).order('title'));
  return rows.map(toRecipe);
}

// Recipes from families that share their cookbook with the one that's open.
// (Not other cookbooks I happen to be a member of: those are opened from More.)
export async function listSharedRecipes() {
  const shares = check(await sb.from('household_shares').select('from_household').eq('to_household', session.household.id));
  const from = shares.map(s => s.from_household).filter(id => id !== session.household.id);
  if (!from.length) return [];
  const rows = check(await sb.from('recipes').select('*, households(name)').in('household_id', from).eq('status', 'approved').order('title'));
  return rows.map(toRecipe);
}

export async function getRecipe(id) {
  const row = check(await sb.from('recipes').select('*, households(name)').eq('id', id).maybeSingle());
  return toRecipe(row);
}

export async function getPublicRecipe(id) {
  const client = sb || window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  const { data, error } = await client.rpc('get_public_recipe', { rid: id });
  if (error || !data) return null;
  return { ...toRecipe({ ...data, household_id: null }), householdName: data.household_name, shared: true, public: true };
}

export async function saveRecipe(r) {
  const before = r.id && !r.shared ? await getRecipe(r.id) : null;
  const images = await uploadImages(r.images);
  const row = {
    household_id: session.household.id, title: r.title, categories: r.categories || [], yield: r.yield || '',
    ingredients: r.ingredients || [], steps: r.steps || [], notes: r.notes || '', source: r.source || {}, images,
  };
  let saved;
  if (before) saved = check(await sb.from('recipes').update(row).eq('id', r.id).select().single());
  else saved = check(await sb.from('recipes').insert(row).select().single());
  // Clean up photos that were removed from the recipe.
  if (before) {
    const gone = ownPhotoPaths(before.images).filter(p => !images.some(u => u.endsWith(p)));
    if (gone.length) await sb.storage.from(BUCKET).remove(gone);
  }
  return toRecipe(saved);
}

// Send a copy of one of my recipes to another cookbook I belong to.
// In a cookbook where I'm a contributor, the copy waits for approval there.
export async function copyToHousehold(r, hid) {
  const images = [];
  for (const u of r.images || []) {
    try {
      const blob = await (await fetch(u)).blob();
      const path = `${hid}/${crypto.randomUUID()}.jpg`;
      check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false }));
      images.push(sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
    } catch { images.push(u); }
  }
  const row = {
    household_id: hid, title: r.title, categories: r.categories || [], yield: r.yield || '',
    ingredients: r.ingredients || [], steps: r.steps || [], notes: r.notes || '',
    source: { ...(r.source || {}), copiedFrom: session.household.name }, images,
  };
  return check(await sb.from('recipes').insert(row).select('id, status').single());
}

export async function deleteRecipe(id) {
  const r = await getRecipe(id);
  check(await sb.from('recipes').delete().eq('id', id));
  const paths = ownPhotoPaths(r?.images);
  if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  for (const ev of await listEvents()) {
    if (ev.items.some(i => i.recipeId === id)) await saveEvent({ ...ev, items: ev.items.filter(i => i.recipeId !== id) });
  }
}

// ---------- Events ----------
export async function listEvents(householdId = session.household.id) {
  const rows = check(await sb.from('events').select('*').eq('household_id', householdId).order('date', { ascending: false }));
  return rows.map(toEvent);
}

export async function getEvent(id) {
  return toEvent(check(await sb.from('events').select('*').eq('id', id).maybeSingle()));
}

export async function saveEvent(e) {
  const row = { household_id: session.household.id, name: e.name, date: e.date || null, notes: e.notes || '', items: e.items || [] };
  const saved = e.id
    ? check(await sb.from('events').update(row).eq('id', e.id).select().single())
    : check(await sb.from('events').insert(row).select().single());
  return toEvent(saved);
}

export const deleteEvent = id => sb.from('events').delete().eq('id', id).then(check);

// ---------- Moving this phone's recipes into the family cookbook ----------
export async function importFromDevice(data, onProgress = () => {}) {
  const recipes = (data.recipes || []).filter(r => !r.sample);
  const idMap = {};
  let n = 0;
  for (const r of recipes) {
    const saved = await saveRecipe({ ...r, id: null, shared: false });
    idMap[r.id] = saved.id;
    onProgress(++n, recipes.length);
  }
  const events = (data.events || []).filter(e => !e.sample);
  for (const e of events) {
    const items = (e.items || []).filter(i => idMap[i.recipeId]).map(i => ({ ...i, recipeId: idMap[i.recipeId] }));
    await saveEvent({ ...e, id: null, items });
  }
  return { recipes: recipes.length, events: events.length };
}

export async function exportAll() {
  const [recipes, events] = await Promise.all([listRecipes(), listEvents()]);
  return { app: 'fork', version: 1, exportedAt: new Date().toISOString(), household: session.household.name, recipes, events };
}

// ---------- Card reading & link import (Edge Function "read-card") ----------
async function callReader(body) {
  const { data, error } = await sb.functions.invoke('read-card', { body: { ...body, householdId: session.household?.id } });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.error || msg; } catch { /* keep message */ }
    if (/not found|404/i.test(msg)) msg = 'The card reader isn’t installed in Supabase yet.';
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}
// ---------- Card-reader usage ----------
export const readerUsage = () => sb.rpc('reader_usage_for', { hid: session.household.id }).then(check);
export const readerUsageAll = () => sb.rpc('reader_usage_all').then(check);
export const setReaderLimit = (hid, lim) => sb.rpc('set_reader_limit', { hid, lim }).then(check);

export const readCard = (images, categories) => callReader({ images, categories });
export const importUrl = (url, categories) => callReader({ url, categories });
