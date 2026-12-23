// Fork data layer.
// Phase 1 keeps everything on this device in IndexedDB.
// Phase 2 swaps this module for a Supabase-backed one with the same API,
// so the screens don't need to change.

import { SAMPLE_RECIPES, SAMPLE_EVENTS } from './samples.js?v=0.6.1';

const DB_NAME = 'fork';
const DB_VERSION = 1;
let dbPromise;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('recipes')) db.createObjectStore('recipes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(storeName, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const out = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

const now = () => new Date().toISOString();

// ---- Recipes ----
export const listRecipes = () =>
  run('recipes', 'readonly', s => s.getAll()).then(rs => rs.sort((a, b) => a.title.localeCompare(b.title)));
export const getRecipe = id => run('recipes', 'readonly', s => s.get(id));
export async function saveRecipe(r) {
  const rec = { ...r, id: r.id || uid(), updatedAt: now(), createdAt: r.createdAt || now() };
  await run('recipes', 'readwrite', s => s.put(rec));
  return rec;
}
export async function deleteRecipe(id) {
  await run('recipes', 'readwrite', s => s.delete(id));
  // Remove it from any events that used it.
  const events = await listEvents();
  for (const ev of events) {
    if ((ev.items || []).some(i => i.recipeId === id)) {
      ev.items = ev.items.filter(i => i.recipeId !== id);
      await saveEvent(ev);
    }
  }
}

// ---- Events ----
export const listEvents = () =>
  run('events', 'readonly', s => s.getAll()).then(es => es.sort((a, b) => (b.date || '').localeCompare(a.date || '')));
export const getEvent = id => run('events', 'readonly', s => s.get(id));
export async function saveEvent(e) {
  const ev = { items: [], notes: '', ...e, id: e.id || uid(), updatedAt: now(), createdAt: e.createdAt || now() };
  await run('events', 'readwrite', s => s.put(ev));
  return ev;
}
export const deleteEvent = id => run('events', 'readwrite', s => s.delete(id));

// ---- Meta / setup ----
const getMeta = key => run('meta', 'readonly', s => s.get(key));
const setMeta = (key, val) => run('meta', 'readwrite', s => s.put(val, key));

export async function seedIfNew() {
  if (await getMeta('seeded')) return;
  for (const r of SAMPLE_RECIPES) await run('recipes', 'readwrite', s => s.put({ ...r, sample: true, createdAt: now(), updatedAt: now() }));
  for (const e of SAMPLE_EVENTS) await run('events', 'readwrite', s => s.put({ ...e, sample: true, createdAt: now(), updatedAt: now() }));
  await setMeta('seeded', true);
}

export async function removeSamples() {
  const [rs, es] = await Promise.all([listRecipes(), listEvents()]);
  for (const r of rs) if (r.sample) await run('recipes', 'readwrite', s => s.delete(r.id));
  for (const e of es) if (e.sample) await run('events', 'readwrite', s => s.delete(e.id));
}

export async function exportAll() {
  const [recipes, events] = await Promise.all([listRecipes(), listEvents()]);
  return { app: 'fork', version: 1, exportedAt: now(), recipes, events };
}

export async function importAll(data) {
  if (!data || data.app !== 'fork') throw new Error('That file is not a Fork backup.');
  for (const r of data.recipes || []) await run('recipes', 'readwrite', s => s.put(r));
  for (const e of data.events || []) await run('events', 'readwrite', s => s.put(e));
  return { recipes: (data.recipes || []).length, events: (data.events || []).length };
}

// After recipes move into family sync, clear this device's copy.
export async function clearAll() {
  await run('recipes', 'readwrite', s => s.clear());
  await run('events', 'readwrite', s => s.clear());
}
