import * as store from './store.js';
import { scaleLine, scaleYield, fmt } from './scale.js';
import { compressImage } from './images.js';

const view = document.getElementById('view');
const dlg = document.getElementById('dlg');
const CATEGORY_SUGGESTIONS = ['Appetizers', 'Breads', 'Breakfast', 'Soups', 'Salads', 'Sides', 'Main Dishes', 'Casseroles', 'Desserts', 'Cookies', 'Cakes', 'Pies', 'Bars', 'Candy', 'Drinks', 'Holidays', 'Parties'];

// Small UI state kept between screens.
const state = { q: '', cat: 'All', scale: {}, weights: false, pendingImages: [], pendingSource: null, evq: '', evFrom: '', evTo: '' };

// ---------- helpers ----------
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = sel => view.querySelector(sel);
const $$ = sel => [...view.querySelectorAll(sel)];

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('on'), 2200);
}

function fmtDate(iso, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
}

function dateSearchText(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return [iso, `${m}/${d}/${y}`, `${m}/${d}`, dt.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }), dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }), dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })].join(' ').toLowerCase();
}

const shareUrl = id => `${location.origin}${location.pathname}#/r/${encodeURIComponent(id)}`;

function qrSvg(text) {
  const q = window.qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

function openDialog(html, bind) {
  dlg.innerHTML = html;
  dlg.showModal();
  dlg.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => dlg.close()));
  bind && bind(dlg);
}
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

function viewImage(src) {
  const v = document.createElement('div');
  v.className = 'viewer';
  v.innerHTML = `<img src="${src}" alt="Recipe card">`;
  v.addEventListener('click', () => v.remove());
  document.body.appendChild(v);
}

function sourceLine(r) {
  const s = r.source || {};
  if (s.type === 'url' && s.url) {
    const site = s.site || (() => { try { return new URL(s.url).hostname.replace(/^www\./, ''); } catch { return s.url; } })();
    return `From <a href="${h(s.url)}" target="_blank" rel="noopener">${h(site)}</a>${s.author ? ` · by ${h(s.author)}` : ''}`;
  }
  if (s.from) return `From ${h(s.from)}${s.type === 'card' && !/card/i.test(s.from) ? '’s recipe card' : ''}`;
  return '';
}

// ---------- router ----------
const routes = [
  [/^#\/?$/, listView],
  [/^#\/recipe\/(.+)$/, id => recipeView(decodeURIComponent(id))],
  [/^#\/r\/(.+)$/, id => recipeView(decodeURIComponent(id), { shared: true })],
  [/^#\/new$/, () => editView(null)],
  [/^#\/edit\/(.+)$/, id => editView(decodeURIComponent(id))],
  [/^#\/scan$/, scanView],
  [/^#\/import$/, importView],
  [/^#\/events$/, eventsView],
  [/^#\/event\/(.+)$/, id => eventView(decodeURIComponent(id))],
  [/^#\/print\/(.+)$/, id => printView(decodeURIComponent(id))],
  [/^#\/more$/, moreView],
];

async function render() {
  const hash = location.hash || '#/';
  const tab = hash.startsWith('#/scan') || hash.startsWith('#/import') ? 'scan' : hash.startsWith('#/event') ? 'events' : hash.startsWith('#/more') ? 'more' : 'recipes';
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      try { await fn(...m.slice(1)); } catch (err) { console.error(err); view.innerHTML = `<div class="empty">Something went wrong: ${h(err.message)}</div>`; }
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', () => { render().then(() => window.scrollTo(0, 0)); });

// ---------- Recipes list ----------
async function listView() {
  const [recipes, events] = await Promise.all([store.listRecipes(), store.listEvents()]);
  const cats = [...new Set(recipes.flatMap(r => r.categories || []))].sort();
  if (state.cat !== 'All' && !cats.includes(state.cat)) state.cat = 'All';

  view.innerHTML = `
    <header class="top"><h1 class="brand">Fork</h1><a class="btn small" href="#/new">+ New</a></header>
    <input id="q" type="search" placeholder="Search recipes, ingredients, events, dates…" value="${h(state.q)}" autocomplete="off">
    <div class="chips">${['All', ...cats].map(c => `<button class="chip ${state.cat === c ? 'on' : ''}" data-c="${h(c)}">${h(c)}</button>`).join('')}</div>
    <div id="results" class="list"></div>`;

  const draw = () => {
    const q = state.q.trim().toLowerCase();
    const viaEvent = new Map(); // recipeId -> [event names]
    if (q) {
      for (const ev of events) {
        if (ev.name.toLowerCase().includes(q) || dateSearchText(ev.date).includes(q)) {
          for (const it of ev.items || []) {
            if (!viaEvent.has(it.recipeId)) viaEvent.set(it.recipeId, []);
            viaEvent.get(it.recipeId).push(ev.name);
          }
        }
      }
    }
    const shown = recipes.filter(r => {
      if (state.cat !== 'All' && !(r.categories || []).includes(state.cat)) return false;
      if (!q) return true;
      const hay = [r.title, ...(r.categories || []), ...(r.ingredients || []), r.source?.from, r.source?.site].join(' ').toLowerCase();
      return hay.includes(q) || viaEvent.has(r.id);
    });
    const res = $('#results');
    if (!recipes.length) {
      res.innerHTML = `<div class="empty">No recipes yet.<br><a class="btn" href="#/scan">📷 Scan your first card</a></div>`;
      return;
    }
    if (!shown.length) { res.innerHTML = `<div class="empty">Nothing matches “${h(state.q)}”.</div>`; return; }
    res.innerHTML = shown.map(r => `
      <a class="item" href="#/recipe/${encodeURIComponent(r.id)}">
        ${r.images?.[0] ? `<img class="thumb" src="${r.images[0]}" alt="">` : `<div class="thumb">${h(r.title[0] || '?')}</div>`}
        <div>
          <h3>${h(r.title)}</h3>
          <div class="meta">${(r.categories || []).map(c => `<span class="tag">${h(c)}</span>`).join('')}${r.yield ? ` ${h(r.yield)}` : ''}</div>
          ${viaEvent.has(r.id) ? `<div>${viaEvent.get(r.id).map(n => `<span class="tag event">📅 ${h(n)}</span>`).join('')}</div>` : ''}
        </div>
      </a>`).join('');
  };
  draw();
  $('#q').addEventListener('input', e => { state.q = e.target.value; draw(); });
  $$('.chip').forEach(b => b.addEventListener('click', () => { state.cat = b.dataset.c; $$('.chip').forEach(x => x.classList.toggle('on', x === b)); draw(); }));
}

// ---------- Recipe page ----------
async function recipeView(id, { shared = false } = {}) {
  const r = await store.getRecipe(id);
  if (!r) {
    view.innerHTML = `<div class="empty">${shared ? 'This recipe isn’t on this device yet. Shared links will open for anyone once family sync is set up.' : 'Recipe not found.'}<br><a class="btn" href="#/">Back to recipes</a></div>`;
    return;
  }
  const events = (await store.listEvents()).filter(ev => (ev.items || []).some(i => i.recipeId === id));
  const factor = state.scale[id] ?? 1;

  const ingHtml = () => {
    const f = state.scale[id] ?? 1;
    return (r.ingredients || []).map(line => {
      const s = scaleLine(line, f, { weights: state.weights });
      if (s.kind === 'header') return `<li class="hdr">${h(s.text)}</li>`;
      if (s.kind === 'blank') return '';
      if (s.kind !== 'ing') return `<li>${h(s.text)}</li>`;
      return `<li><span class="q">${h(s.qtyText)}${s.paren ? ' ' + h(s.paren) : ''}${s.unitText ? ' ' + h(s.unitText) : ''}</span> ${h(s.item)}
        ${s.weight ? `<span class="wt">${h(s.weight)}</span>` : ''}
        ${s.uneven ? `<span class="uneven">⚠ Doesn’t divide evenly — round up or down</span>` : ''}</li>`;
    }).join('');
  };

  const presets = [0.5, 1, 1.5, 2, 3];
  view.innerHTML = `
    <header class="top"><a class="back" href="#/">‹ Recipes</a>${shared ? '' : `<a class="btn small ghost" href="#/edit/${encodeURIComponent(id)}">Edit</a>`}</header>
    ${r.images?.length ? `<div class="photos">${r.images.map((src, i) => `<img src="${src}" data-i="${i}" alt="Original card ${i + 1}">`).join('')}</div>` : ''}
    <h2 class="title">${h(r.title)}</h2>
    <div>${(r.categories || []).map(c => `<span class="tag">${h(c)}</span>`).join('')}</div>
    <div class="yield" id="yield">${h(scaleYield(r.yield, factor))}</div>

    <div class="section">
      <h4>Batch size</h4>
      <div class="scalebar">
        ${presets.map(p => `<button class="chip ${p === factor ? 'on' : ''}" data-f="${p}">${p === 0.5 ? '½' : p}×</button>`).join('')}
        <input id="custom" type="number" min="0.1" step="0.25" inputmode="decimal" placeholder="Other" value="${presets.includes(factor) ? '' : factor}" aria-label="Custom batch size">
      </div>
      <label class="toggle"><input type="checkbox" id="wt" ${state.weights ? 'checked' : ''}> Show approximate weights</label>
    </div>

    <div class="section"><h4>Ingredients</h4><ul class="ings" id="ings">${ingHtml()}</ul></div>
    ${r.steps?.length ? `<div class="section"><h4>Directions</h4><ol class="steps">${r.steps.map(s => `<li>${h(s)}</li>`).join('')}</ol></div>` : ''}
    ${r.notes ? `<div class="section"><h4>Notes</h4><div class="note">${h(r.notes)}</div></div>` : ''}
    ${sourceLine(r) ? `<p class="source">${sourceLine(r)}</p>` : ''}

    ${shared ? '' : `
    <div class="section"><h4>Used at</h4>
      ${events.length ? events.map(ev => {
        const it = ev.items.find(i => i.recipeId === id);
        return `<a class="used" href="#/event/${encodeURIComponent(ev.id)}"><b>${h(ev.name)}</b> · ${h(fmtDate(ev.date))}${it.scale && it.scale !== 1 ? ` · ${fmt(it.scale)}× batch` : ''}${it.notes ? `<div class="note">${h(it.notes)}</div>` : ''}</a>`;
      }).join('') : '<div class="hint">Not logged at any events yet.</div>'}
    </div>
    <div class="actions">
      <button class="btn" id="addev">📅 Add to event</button>
      <button class="btn plain" id="share">🔗 Share / QR</button>
      <a class="btn plain" href="#/print/${encodeURIComponent(id)}">🖨 Print card</a>
      <button class="btn danger" id="del">Delete</button>
    </div>`}`;

  const setFactor = f => {
    if (!(f > 0)) return;
    state.scale[id] = f;
    $$('.scalebar .chip').forEach(b => b.classList.toggle('on', +b.dataset.f === f));
    $('#ings').innerHTML = ingHtml();
    $('#yield').textContent = scaleYield(r.yield, f);
  };
  $$('.scalebar .chip').forEach(b => b.addEventListener('click', () => { $('#custom').value = ''; setFactor(+b.dataset.f); }));
  $('#custom').addEventListener('input', e => { const v = parseFloat(e.target.value); if (v > 0) setFactor(v); });
  $('#wt').addEventListener('change', e => { state.weights = e.target.checked; $('#ings').innerHTML = ingHtml(); });
  $$('.photos img').forEach(img => img.addEventListener('click', () => viewImage(img.src)));
  if (shared) return;

  $('#del').addEventListener('click', async () => {
    if (!confirm(`Delete “${r.title}”? This also removes it from any events.`)) return;
    await store.deleteRecipe(id);
    toast('Recipe deleted');
    location.hash = '#/';
  });

  $('#share').addEventListener('click', () => {
    const url = shareUrl(id);
    openDialog(`
      <h3>Share “${h(r.title)}”</h3>
      <div class="qr">${qrSvg(url)}</div>
      <p class="hint">Scan with a phone camera to open this recipe. Until family sync is set up, links only open on devices that already have the recipe.</p>
      <div class="row">
        ${navigator.share ? '<button class="btn" id="nshare">Share…</button>' : ''}
        <button class="btn plain" id="copy">Copy link</button>
        <button class="btn ghost" data-close>Done</button>
      </div>`, d => {
      d.querySelector('#copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { prompt('Copy this link:', url); } });
      d.querySelector('#nshare')?.addEventListener('click', () => navigator.share({ title: r.title, url }).catch(() => {}));
    });
  });

  $('#addev').addEventListener('click', async () => {
    const all = await store.listEvents();
    const f = state.scale[id] ?? 1;
    openDialog(`
      <h3>Add to an event</h3>
      <div class="hint">Logs this recipe at ${fmt(f)}× batch. You can add notes on the event page.</div>
      <label class="f">New event</label>
      <input type="text" id="evname" placeholder="e.g. Helen's Graduation Open House">
      <input type="date" id="evdate" style="margin-top:8px" value="${new Date().toISOString().slice(0, 10)}">
      <button class="btn wide" id="evnew" style="margin-top:10px">Create event &amp; add</button>
      ${all.length ? `<label class="f">Or pick an existing event</label><div class="picklist">${all.map(ev => `<button class="pick" data-id="${h(ev.id)}">${h(ev.name)}<small>${h(fmtDate(ev.date))}</small></button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:12px"><button class="btn ghost" data-close>Cancel</button></div>`, d => {
      const addTo = async ev => {
        ev.items = ev.items || [];
        if (!ev.items.some(i => i.recipeId === id)) ev.items.push({ recipeId: id, scale: f, notes: '' });
        await store.saveEvent(ev);
        d.close();
        location.hash = `#/event/${encodeURIComponent(ev.id)}`;
      };
      d.querySelector('#evnew').addEventListener('click', async () => {
        const name = d.querySelector('#evname').value.trim();
        if (!name) { d.querySelector('#evname').focus(); return; }
        await addTo({ name, date: d.querySelector('#evdate').value, items: [] });
      });
      d.querySelectorAll('.pick').forEach(b => b.addEventListener('click', async () => addTo(await store.getEvent(b.dataset.id))));
    });
  });
}

// ---------- Edit / new ----------
async function editView(id) {
  const all = await store.listRecipes();
  let r = id ? await store.getRecipe(id) : null;
  if (id && !r) { view.innerHTML = '<div class="empty">Recipe not found.</div>'; return; }
  if (!r) {
    r = { title: '', categories: [], yield: '', ingredients: [], steps: [], notes: '', images: state.pendingImages.slice(), source: state.pendingSource || (state.pendingImages.length ? { type: 'card', from: '' } : { type: 'card', from: '' }) };
    state.pendingImages = [];
    state.pendingSource = null;
  }
  let images = (r.images || []).slice();
  const knownCats = [...new Set([...CATEGORY_SUGGESTIONS, ...all.flatMap(x => x.categories || [])])].sort();
  const src = r.source || { type: 'card' };

  view.innerHTML = `
    <header class="top"><a class="back" href="${id ? `#/recipe/${encodeURIComponent(id)}` : '#/'}">‹ Cancel</a><button class="btn small" id="save">Save</button></header>
    <h2 class="title">${id ? 'Edit recipe' : 'New recipe'}</h2>

    <div id="shots" class="shots"></div>
    <label class="btn plain small"><input type="file" id="addimg" accept="image/*" hidden multiple>📷 Add card photo</label>

    <label class="f" for="title">Recipe name</label>
    <input type="text" id="title" value="${h(r.title)}" placeholder="e.g. Grandma’s Apple Crisp">

    <label class="f" for="cats">Categories</label>
    <input type="text" id="cats" value="${h((r.categories || []).join(', '))}" placeholder="Desserts, Holidays">
    <div class="chips" id="catpick">${knownCats.map(c => `<button type="button" class="chip" data-c="${h(c)}">${h(c)}</button>`).join('')}</div>

    <label class="f" for="yield">Makes / serves</label>
    <input type="text" id="yield" value="${h(r.yield)}" placeholder="Makes 24 cookies">

    <label class="f" for="ings">Ingredients</label>
    <textarea id="ings" rows="8" placeholder="2 cups flour&#10;1 tsp baking soda&#10;Frosting:&#10;1 cup powdered sugar">${h((r.ingredients || []).join('\n'))}</textarea>
    <div class="hint">One per line. End a line with “:” to make a heading (like “Frosting:”).</div>

    <label class="f" for="steps">Directions</label>
    <textarea id="steps" rows="8" placeholder="One step per line">${h((r.steps || []).join('\n'))}</textarea>

    <label class="f" for="notes">Notes</label>
    <textarea id="notes" rows="3" placeholder="Tips, substitutions, family stories…">${h(r.notes)}</textarea>

    <div class="section">
      <h4>Where it came from</h4>
      <select id="stype">
        <option value="card" ${src.type === 'card' ? 'selected' : ''}>Recipe card</option>
        <option value="url" ${src.type === 'url' ? 'selected' : ''}>Website</option>
        <option value="other" ${src.type === 'other' ? 'selected' : ''}>Cookbook / other</option>
      </select>
      <div id="sfrom"><label class="f">Whose card / which book</label><input type="text" id="from" value="${h(src.from)}" placeholder="Grandma Ruth"></div>
      <div id="surl"><label class="f">Web address</label><input type="url" id="url" value="${h(src.url)}" placeholder="https://…">
        <label class="f">Site name</label><input type="text" id="site" value="${h(src.site)}">
        <label class="f">Author</label><input type="text" id="author" value="${h(src.author)}"></div>
    </div>
    <button class="btn wide" id="save2">Save recipe</button>`;

  const drawShots = () => {
    $('#shots').innerHTML = images.map((s, i) => `<div class="shot"><img src="${s}" alt=""><button data-i="${i}" aria-label="Remove photo">✕</button></div>`).join('');
    $$('#shots button').forEach(b => b.addEventListener('click', () => { images.splice(+b.dataset.i, 1); drawShots(); }));
  };
  drawShots();
  $('#addimg').addEventListener('change', async e => {
    for (const f of e.target.files) images.push(await compressImage(f));
    e.target.value = '';
    drawShots();
  });
  const syncSrc = () => { const t = $('#stype').value; $('#surl').hidden = t !== 'url'; $('#sfrom').hidden = t === 'url'; };
  $('#stype').addEventListener('change', syncSrc);
  syncSrc();
  $$('#catpick .chip').forEach(b => b.addEventListener('click', () => {
    const cur = $('#cats').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!cur.includes(b.dataset.c)) cur.push(b.dataset.c);
    $('#cats').value = cur.join(', ');
  }));

  const save = async () => {
    const title = $('#title').value.trim();
    if (!title) { $('#title').focus(); toast('Give the recipe a name'); return; }
    const lines = v => v.split('\n').map(s => s.trim()).filter(Boolean);
    const t = $('#stype').value;
    const rec = await store.saveRecipe({
      ...r,
      title,
      categories: [...new Set($('#cats').value.split(',').map(s => s.trim()).filter(Boolean))],
      yield: $('#yield').value.trim(),
      ingredients: lines($('#ings').value),
      steps: lines($('#steps').value),
      notes: $('#notes').value.trim(),
      images,
      source: t === 'url'
        ? { type: 'url', url: $('#url').value.trim(), site: $('#site').value.trim(), author: $('#author').value.trim(), importedAt: r.source?.importedAt || new Date().toISOString() }
        : { type: t, from: $('#from').value.trim() },
      sample: false,
    });
    toast('Saved');
    location.hash = `#/recipe/${encodeURIComponent(rec.id)}`;
  };
  $('#save').addEventListener('click', save);
  $('#save2').addEventListener('click', save);
}

// ---------- Scan ----------
async function scanView() {
  let shots = state.pendingImages.slice();
  view.innerHTML = `
    <header class="top"><h1>Scan a card</h1><a class="btn small ghost" href="#/import">🔗 From a link</a></header>
    <p class="sub">Take a photo of the front, and the back too if the recipe continues.</p>
    <label class="drop"><input type="file" id="cam" accept="image/*" capture="environment" hidden>
      <span class="big">📷</span><b>Take a photo</b><span class="hint">Lay the card flat in good light</span></label>
    <label class="btn plain small" style="margin-top:10px"><input type="file" id="lib" accept="image/*" multiple hidden>Choose from Photos</label>
    <div class="shots" id="shots"></div>
    <div id="next"></div>`;

  const draw = () => {
    $('#shots').innerHTML = shots.map((s, i) => `<div class="shot"><img src="${s}" alt="Card photo ${i + 1}"><button data-i="${i}" aria-label="Remove">✕</button></div>`).join('');
    $$('#shots button').forEach(b => b.addEventListener('click', () => { shots.splice(+b.dataset.i, 1); state.pendingImages = shots.slice(); draw(); }));
    $('#next').innerHTML = shots.length ? `
      <div class="notice">✨ <b>Automatic card reading</b> turns on after the setup step (it uses Claude to read handwriting). For now, type the recipe in — the photo stays attached so you can read it while you type.</div>
      <button class="btn wide" disabled>Read card automatically</button>
      <button class="btn wide plain" id="type" style="margin-top:10px">Type it in →</button>` : '';
    $('#type')?.addEventListener('click', () => { state.pendingImages = shots.slice(); location.hash = '#/new'; });
  };
  const add = async files => {
    for (const f of files) shots.push(await compressImage(f));
    state.pendingImages = shots.slice();
    draw();
  };
  $('#cam').addEventListener('change', e => { add(e.target.files); e.target.value = ''; });
  $('#lib').addEventListener('change', e => { add(e.target.files); e.target.value = ''; });
  draw();
}

// ---------- Import from link ----------
async function importView() {
  view.innerHTML = `
    <header class="top"><a class="back" href="#/scan">‹ Scan</a></header>
    <h2 class="title">Add from a link</h2>
    <p class="sub">Paste a recipe page’s address. Fork keeps the link, site and author with the recipe.</p>
    <input type="url" id="url" placeholder="https://www.example.com/best-chili" inputmode="url">
    <div class="notice">✨ <b>Automatic import</b> turns on after the setup step. For now Fork saves the source details and you add the recipe text.</div>
    <button class="btn wide" id="go">Continue →</button>`;
  $('#go').addEventListener('click', () => {
    const url = $('#url').value.trim();
    let site = '';
    try { site = new URL(url).hostname.replace(/^www\./, ''); } catch { toast('That doesn’t look like a web address'); return; }
    state.pendingSource = { type: 'url', url, site, author: '' };
    state.pendingImages = [];
    location.hash = '#/new';
  });
}

// ---------- Events ----------
async function eventsView() {
  const [events, recipes] = await Promise.all([store.listEvents(), store.listRecipes()]);
  const byId = Object.fromEntries(recipes.map(r => [r.id, r]));
  view.innerHTML = `
    <header class="top"><h1>Events</h1><button class="btn small" id="new">+ New</button></header>
    <div class="filters">
      <input class="full" type="search" id="q" placeholder="Search events or recipes…" value="${h(state.evq)}">
      <div><label>From</label><input type="date" id="from" value="${h(state.evFrom)}"></div>
      <div><label>To</label><input type="date" id="to" value="${h(state.evTo)}"></div>
    </div>
    <div class="list" id="list"></div>`;

  const draw = () => {
    const q = state.evq.trim().toLowerCase();
    const shown = events.filter(ev => {
      if (state.evFrom && ev.date < state.evFrom) return false;
      if (state.evTo && ev.date > state.evTo) return false;
      if (!q) return true;
      const names = (ev.items || []).map(i => byId[i.recipeId]?.title || '').join(' ');
      return [ev.name, ev.notes, names].join(' ').toLowerCase().includes(q) || dateSearchText(ev.date).includes(q);
    });
    $('#list').innerHTML = !events.length
      ? `<div class="empty">No events yet. Log the recipes you make for open houses, holidays and get-togethers.</div>`
      : !shown.length ? `<div class="empty">No events match.</div>`
      : shown.map(ev => `
        <a class="item" href="#/event/${encodeURIComponent(ev.id)}">
          <div class="thumb" style="font-size:13px;line-height:1.1;text-align:center">${h(fmtDate(ev.date, { month: 'short' }))}<br><b style="font-size:22px">${h(fmtDate(ev.date, { day: 'numeric' }))}</b></div>
          <div><h3>${h(ev.name)}</h3><div class="meta">${h(fmtDate(ev.date))} · ${(ev.items || []).length} recipe${(ev.items || []).length === 1 ? '' : 's'}</div>
          <div class="meta">${(ev.items || []).slice(0, 3).map(i => h(byId[i.recipeId]?.title || '')).filter(Boolean).join(', ')}</div></div>
        </a>`).join('');
  };
  draw();
  $('#q').addEventListener('input', e => { state.evq = e.target.value; draw(); });
  $('#from').addEventListener('change', e => { state.evFrom = e.target.value; draw(); });
  $('#to').addEventListener('change', e => { state.evTo = e.target.value; draw(); });
  $('#new').addEventListener('click', () => editEventDialog(null));
}

function editEventDialog(ev) {
  openDialog(`
    <h3>${ev ? 'Edit event' : 'New event'}</h3>
    <label class="f">Event name</label><input type="text" id="n" value="${h(ev?.name)}" placeholder="Helen's Graduation Open House">
    <label class="f">Date</label><input type="date" id="d" value="${h(ev?.date || new Date().toISOString().slice(0, 10))}">
    <div class="row" style="margin-top:14px"><button class="btn" id="ok">${ev ? 'Save' : 'Create'}</button><button class="btn ghost" data-close>Cancel</button></div>`, d => {
    d.querySelector('#ok').addEventListener('click', async () => {
      const name = d.querySelector('#n').value.trim();
      if (!name) { d.querySelector('#n').focus(); return; }
      const saved = await store.saveEvent({ ...(ev || { items: [], notes: '' }), name, date: d.querySelector('#d').value });
      d.close();
      if (ev) render(); else location.hash = `#/event/${encodeURIComponent(saved.id)}`;
    });
  });
}

async function eventView(id) {
  const [ev, recipes] = await Promise.all([store.getEvent(id), store.listRecipes()]);
  if (!ev) { view.innerHTML = '<div class="empty">Event not found.<br><a class="btn" href="#/events">Back</a></div>'; return; }
  const byId = Object.fromEntries(recipes.map(r => [r.id, r]));
  const scales = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10];

  view.innerHTML = `
    <header class="top"><a class="back" href="#/events">‹ Events</a><button class="btn small ghost" id="edit">Edit</button></header>
    <h2 class="title">${h(ev.name)}</h2>
    <div class="yield">${h(fmtDate(ev.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</div>
    <div class="section"><h4>Event notes</h4><textarea id="evnotes" placeholder="Guest count, what worked, what to change…">${h(ev.notes)}</textarea></div>
    <div class="section"><h4>Recipes made</h4>
      ${(ev.items || []).length ? ev.items.map((it, i) => {
        const r = byId[it.recipeId];
        const sc = scales.includes(it.scale) ? scales : [...scales, it.scale].sort((a, b) => a - b);
        return `<div class="evrec">
          <div class="row"><a href="#/recipe/${encodeURIComponent(it.recipeId)}"><b>${h(r?.title || 'Deleted recipe')}</b></a>
            <button class="btn small danger" data-rm="${i}">Remove</button></div>
          <div class="row" style="margin-top:6px"><span class="hint">Batch size</span>
            <select data-sc="${i}">${sc.map(s => `<option value="${s}" ${s === (it.scale || 1) ? 'selected' : ''}>${s === 0.5 ? '½' : fmt(s)}×</option>`).join('')}</select></div>
          <textarea data-note="${i}" placeholder="Notes about this recipe at this event…">${h(it.notes)}</textarea>
        </div>`;
      }).join('') : '<div class="hint">No recipes logged yet.</div>'}
      <button class="btn wide" id="add" style="margin-top:12px">+ Add a recipe</button>
    </div>
    <button class="btn danger wide" id="del">Delete event</button>`;

  const persist = async () => { await store.saveEvent(ev); toast('Saved'); };
  $('#evnotes').addEventListener('change', e => { ev.notes = e.target.value; persist(); });
  $$('[data-note]').forEach(t => t.addEventListener('change', () => { ev.items[+t.dataset.note].notes = t.value; persist(); }));
  $$('[data-sc]').forEach(s => s.addEventListener('change', () => { ev.items[+s.dataset.sc].scale = +s.value; persist(); }));
  $$('[data-rm]').forEach(b => b.addEventListener('click', async () => { ev.items.splice(+b.dataset.rm, 1); await store.saveEvent(ev); render(); }));
  $('#edit').addEventListener('click', () => editEventDialog(ev));
  $('#del').addEventListener('click', async () => {
    if (!confirm(`Delete “${ev.name}”? The recipes themselves stay.`)) return;
    await store.deleteEvent(id);
    location.hash = '#/events';
  });
  $('#add').addEventListener('click', () => {
    const used = new Set(ev.items.map(i => i.recipeId));
    const avail = recipes.filter(r => !used.has(r.id));
    openDialog(`
      <h3>Add a recipe</h3>
      <input type="search" id="pq" placeholder="Search recipes…">
      <div class="picklist" id="pl"></div>
      <div class="row" style="margin-top:12px"><button class="btn ghost" data-close>Cancel</button></div>`, d => {
      const draw = () => {
        const q = d.querySelector('#pq').value.toLowerCase();
        d.querySelector('#pl').innerHTML = avail.filter(r => r.title.toLowerCase().includes(q)).map(r => `<button class="pick" data-id="${h(r.id)}">${h(r.title)}<small>${h((r.categories || []).join(', '))}</small></button>`).join('') || '<div class="hint" style="padding:10px">No recipes to add.</div>';
        d.querySelectorAll('.pick').forEach(b => b.addEventListener('click', async () => {
          ev.items.push({ recipeId: b.dataset.id, scale: 1, notes: '' });
          await store.saveEvent(ev);
          d.close();
          render();
        }));
      };
      d.querySelector('#pq').addEventListener('input', draw);
      draw();
    });
  });
}

// ---------- Print ----------
async function printView(id) {
  const r = await store.getRecipe(id);
  if (!r) { view.innerHTML = '<div class="empty">Recipe not found.</div>'; return; }
  const f = state.scale[id] ?? 1;
  const ings = (r.ingredients || []).map(line => {
    const s = scaleLine(line, f);
    if (s.kind === 'header') return `</ul><b>${h(s.text)}</b><ul>`;
    if (s.kind !== 'ing') return `<li>${h(s.text)}</li>`;
    return `<li><b>${h(s.qtyText)}${s.paren ? ' ' + h(s.paren) : ''}${s.unitText ? ' ' + h(s.unitText) : ''}</b> ${h(s.item)}</li>`;
  }).join('');
  view.innerHTML = `
    <div class="printbar noprint">
      <header class="top"><a class="back" href="#/recipe/${encodeURIComponent(id)}">‹ Back</a><button class="btn small" id="print">🖨 Print</button></header>
      <p class="hint">Sized for 4×6 cards${f !== 1 ? ` · printing at ${fmt(f)}× batch` : ''}. In the print dialog, choose 4×6 paper. Long recipes continue onto a second card.</p>
    </div>
    <div class="printcard">
      <div class="phead">
        <div><h1>${h(r.title)}</h1><div class="py">${h(scaleYield(r.yield, f))}</div></div>
        <div class="pqr">${qrSvg(shareUrl(id))}<div>Scan for the recipe</div></div>
      </div>
      <div class="cols">
        <div><ul>${ings}</ul></div>
        <div><ol>${(r.steps || []).map(s => `<li>${h(s)}</li>`).join('')}</ol></div>
      </div>
      ${r.notes ? `<div class="foot">${h(r.notes)}</div>` : ''}
      <div class="foot">${sourceLine(r).replace(/<[^>]+>/g, '')}</div>
    </div>`;
  $('#print').addEventListener('click', () => window.print());
}

// ---------- More ----------
async function moreView() {
  const [recipes, events] = await Promise.all([store.listRecipes(), store.listEvents()]);
  const samples = recipes.filter(r => r.sample).length + events.filter(e => e.sample).length;
  view.innerHTML = `
    <header class="top"><h1>More</h1></header>
    <div class="section"><h4>Your recipe box</h4>
      <div>${recipes.length} recipes · ${events.length} events</div>
      <div class="hint">Stored on this device for now.</div>
    </div>
    <div class="section"><h4>Setup</h4>
      <div>☐ Family sync &amp; sign-in <span class="hint">— coming next</span></div>
      <div>☐ Automatic card reading <span class="hint">— coming next</span></div>
      <div>☐ Import from a link <span class="hint">— coming next</span></div>
      <div>☐ Households &amp; sharing cookbooks <span class="hint">— coming next</span></div>
    </div>
    <div class="section"><h4>Backup</h4>
      <div class="row">
        <button class="btn plain small" id="exp">Download backup</button>
        <label class="btn plain small"><input type="file" id="imp" accept="application/json,.json" hidden>Restore backup</label>
      </div>
      <div class="hint">Backups include card photos. Useful for moving recipes into family sync later.</div>
    </div>
    ${samples ? `<div class="section"><h4>Sample content</h4><button class="btn danger small" id="nosamp">Remove sample recipes &amp; event</button></div>` : ''}
    <div class="section"><h4>Add Fork to your Home Screen</h4>
      <div class="hint">In Safari, tap the Share button, then “Add to Home Screen.”</div>
    </div>
    <p class="hint" style="text-align:center">Fork · version 0.1</p>`;

  $('#exp').addEventListener('click', async () => {
    const data = await store.exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fork-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('#imp').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const res = await store.importAll(JSON.parse(await file.text()));
      toast(`Restored ${res.recipes} recipes and ${res.events} events`);
      render();
    } catch (err) { alert(err.message); }
  });
  $('#nosamp')?.addEventListener('click', async () => {
    if (!confirm('Remove the sample recipes and sample event?')) return;
    await store.removeSamples();
    toast('Samples removed');
    render();
  });
}

// ---------- start ----------
store.seedIfNew().then(render);
