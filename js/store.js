// Chooses where recipes live: family sync (Supabase) when it's set up and the
// person is signed in to a family cookbook, otherwise this device only.

import * as local from './local.js?v=0.6.5';
import * as cloud from './cloud.js?v=0.6.5';

export { cloud, local };
export const isCloud = () => cloud.configured && !!cloud.session.household;
const impl = () => (isCloud() ? cloud : local);

// Roles only exist with family sync; on a single device you can do everything.
export const canEdit = () => !isCloud() || cloud.canEdit();
export const myId = () => cloud.session.user?.id || null;
export const memberName = uid => (isCloud() ? cloud.memberName(uid) : '');

export const listRecipes = () => impl().listRecipes();
export const listSharedRecipes = () => (isCloud() ? cloud.listSharedRecipes() : Promise.resolve([]));
export const getRecipe = id => impl().getRecipe(id);
export const saveRecipe = r => impl().saveRecipe(r);
export const deleteRecipe = id => impl().deleteRecipe(id);
export const listEvents = () => impl().listEvents();
export const getEvent = id => impl().getEvent(id);
export const saveEvent = e => impl().saveEvent(e);
export const deleteEvent = id => impl().deleteEvent(id);
export const exportAll = () => impl().exportAll();

// Events from another family that shared its cookbook with event notes.
export async function listEventsForRecipe(r) {
  if (isCloud() && r.shared && r.householdId) {
    try { return await cloud.listEvents(r.householdId); } catch { return []; }
  }
  return impl().listEvents();
}

// A recipe opened from a QR code / link.
export async function getSharedLinkRecipe(id) {
  try {
    const mine = await impl().getRecipe(id);
    if (mine) return mine;
  } catch { /* not ours, or not signed in */ }
  if (cloud.configured && /^[0-9a-f-]{36}$/i.test(id)) return cloud.getPublicRecipe(id);
  return null;
}

export async function init() {
  if (cloud.configured) await cloud.init();
  if (!isCloud()) await local.seedIfNew();
}
