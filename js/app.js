import * as store from './store.js?v=0.9.1';
import { scaleLine, scaleYield, fmt } from './scale.js?v=0.9.1';
import { compressImage } from './images.js?v=0.9.1';

const view = document.getElementById('view');
const dlg = document.getElementById('dlg');
const CATEGORY_SUGGESTIONS = ['Appetizers', 'Breads', 'Breakfast', 'Soups', 'Salads', 'Sides', 'Main Dishes', 'Casseroles', 'Desserts', 'Cookies', 'Cakes', 'Pies', 'Bars', 'Candy', 'Drinks', 'Holidays', 'Parties'];

const ROLE_LABEL = { owner: 'Owner', editor: 'Editor', contributor: 'Contributor', member: 'Editor' };

// Small UI state kept between screens.
const state = { q: '', cat: 'All', scale: {}, weights: false, pendingImages: [], pendingSource: null, pendingDraft: null, evq: '', evFrom: '', evTo: '', box: 'ours' };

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
  const copied = s.copiedFrom ? ` · Copied from the ${h(s.copiedFrom)} cookbook` : '';
  return baseSource(r, s) + copied;
}
function baseSource(r, s) {
  if (s.type === 'url' && s.url) {
    const site = s.site || (() => { try { return new URL(s.url).hostname.replace(/^www\./, ''); } catch { return s.url; } })();
    return `From <a href="${h(s.url)}" target="_blank" rel="noopener">${h(site)}</a>${s.author ? ` · by ${h(s.author)}` : ''}`;
  }
  if (s.from) return `From ${h(s.from)}${s.type === 'card' && !/card/i.test(s.from) ? '’s recipe card' : ''}`;
  return '';
}

async function knownCategories() {
  const all = await store.listRecipes();
  return [...new Set([...CATEGORY_SUGGESTIONS, ...all.flatMap(x => x.categories || [])])];
}

// ---------- Which cookbook am I in? ----------
const shortName = n => (n || '').length > 22 ? n.slice(0, 21) + '…' : n;

function cookbookTitle() {
  const c = store.cloud;
  if (!store.isCloud()) return '<h1 class="brand">Fork</h1>';
  const role = c.session.member?.role;
  const many = c.session.households.length > 1;
  const name = `<span class="hhname">${h(c.session.household.name)}</span>${many ? '<span class="hhcaret" aria-hidden="true">▾</span>' : ''}`;
  return `<div class="hhtitle">
      <div class="hhkick">Fork${role && role !== 'owner' ? ` · ${h(ROLE_LABEL[role] || role)}` : ''}</div>
      ${many ? `<button class="hhbtn" id="hhsw" aria-label="Switch cookbook: ${h(c.session.household.name)} is open">${name}</button>` : `<h1 class="hhbtn">${name}</h1>`}
    </div>`;
}

function switchCookbookDialog() {
  const c = store.cloud;
  openDialog(`
    <h3>Switch cookbook</h3>
    <div class="picklist">${c.session.households.map(x => `<button class="pick" data-sw="${h(x.id)}" ${x.id === c.session.household.id ? 'aria-current="true"' : ''}>${h(x.name)}${x.id === c.session.household.id ? ' ✓' : ''}<small>${h(ROLE_LABEL[x.role] || x.role)}</small></button>`).join('')}</div>
    <div class="row" style="margin-top:12px"><a class="btn ghost small" href="#/more" data-close>Start or join another…</a><button class="btn ghost" data-close>Cancel</button></div>`, d => {
    d.querySelectorAll('[data-sw]').forEach(b => b.addEventListener('click', async () => {
      d.close();
      if (b.dataset.sw === c.session.household.id) return;
      await c.switchHousehold(b.dataset.sw);
      state.box = 'ours'; state.cat = 'All';
      toast(`Now in ${c.session.household.name}`);
      if (location.hash === '#/' || location.hash === '') render(); else location.hash = '#/';
    }));
  });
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
  [/^#\/event\/([^/]+)\/menu$/, id => eventMenuView(decodeURIComponent(id))],
  [/^#\/em\/(.+)$/, id => eventMenuView(decodeURIComponent(id), { pub: true })],
  [/^#\/menu$/, () => cookbookMenuView()],
  [/^#\/m\/(.+)$/, id => cookbookMenuView(decodeURIComponent(id))],
  [/^#\/event\/(.+)$/, id => eventView(decodeURIComponent(id))],
  [/^#\/print\/(.+)$/, id => printView(decodeURIComponent(id))],
  [/^#\/more$/, moreView],
  [/^#\/help$/, helpView],
];

async function render() {
  const hash = location.hash || '#/';
  const tab = hash.startsWith('#/scan') || hash.startsWith('#/import') ? 'scan' : hash.startsWith('#/event') ? 'events' : hash.startsWith('#/more') ? 'more' : 'recipes';
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  const c = store.cloud;
  const jm = hash.match(/^#\/join\/([A-Za-z0-9]{6})$/);
  if (jm) {
    try { localStorage.setItem('fork.join', jm[1].toUpperCase()); } catch { /* private mode */ }
    if (c.session.user) return joinFromLink();
  }
  const isPublic = /^#\/(r|m|em)\//.test(hash) || hash === '#/help';
  clearInterval(state.menuTimer);
  if (!/menu$|^#\/(m|em)\//.test(hash)) document.body.classList.remove('display');
  document.getElementById('pagesize').textContent = '';
  const gated = c.configured && !isPublic && (!c.session.user || !c.session.household);
  document.getElementById('tabs').hidden = gated || (isPublic && c.configured && !c.session.household);
  if (gated) return c.session.user ? (pendingJoin() ? joinFromLink() : householdView()) : authView();
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      try { await fn(...m.slice(1)); } catch (err) { console.error(err); view.innerHTML = `<div class="empty">Something went wrong: ${h(err.message)}</div>`; }
      return;
    }
  }
  location.hash = '#/';
}
state.curHash = location.hash;
window.addEventListener('hashchange', () => {
  state.lastHash = state.curHash;
  state.curHash = location.hash;
  render().then(() => window.scrollTo(0, 0));
});

// Where a recipe's back link should go: the menu or event it was opened from, else the recipe list.
function recipeBack(id) {
  const prev = state.lastHash || '';
  const enc = encodeURIComponent(id);
  if (/^#\/(menu$|m\/|em\/|event\/[^/]+\/menu$)/.test(prev)) state.backFor = { id, href: prev, label: 'Menu' };
  else if (/^#\/event\/[^/]+$/.test(prev)) state.backFor = { id, href: prev, label: 'Event' };
  else if (!new RegExp(`^#/(edit|print|recipe|r)/${enc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(prev)) state.backFor = null;
  return state.backFor && state.backFor.id === id ? state.backFor : null;
}

// ---------- Recipes list ----------
async function listView() {
  const [own, events, sharedList] = await Promise.all([store.listRecipes(), store.listEvents(), store.listSharedRecipes()]);
  if (!sharedList.length) state.box = 'ours';
  const recipes = state.box === 'shared' ? sharedList : own;
  const hhName = store.isCloud() ? store.cloud.session.household.name : 'Our recipes';
  const sharedNames = [...new Set(sharedList.map(r => r.householdName).filter(Boolean))];
  const sharedLabel = sharedNames.length === 1 ? `From ${shortName(sharedNames[0])}` : 'From other families';
  // A cookbook you own goes on the left: if the shared recipes come from your own cookbook
  // while you're in someone else's, their tab comes first.
  const RANK = { owner: 0, editor: 1, member: 1, contributor: 2 };
  const roleRank = id => { const x = store.isCloud() && store.cloud.session.households.find(y => y.id === id); return x ? (RANK[x.role] ?? 3) : 3; };
  const sharedFirst = store.isCloud() && sharedList.length && Math.min(...sharedList.map(x => roleRank(x.householdId))) < roleRank(store.cloud.session.household.id);
  const oursTab = `<button data-box="ours" class="${state.box === 'ours' ? 'on' : ''}">${h(shortName(hhName))}</button>`;
  const sharedTab = `<button data-box="shared" class="${state.box === 'shared' ? 'on' : ''}">${h(sharedLabel)}</button>`;
  const cats = [...new Set(recipes.flatMap(r => r.categories || []))].sort();
  if (state.cat !== 'All' && !cats.includes(state.cat)) state.cat = 'All';

  view.innerHTML = `
    <header class="top">${cookbookTitle()}<div class="row"><a class="btn small plain" href="#/menu">📜 Menu</a><a class="btn small" href="#/new">+ New</a></div></header>
    ${sharedList.length ? `<div class="seg">${(sharedFirst ? [sharedTab, oursTab] : [oursTab, sharedTab]).join('')}</div>` : ''}
    ${state.box === 'shared' ? `<div class="notice slim">Recipes from ${h(sharedNames.join(', '))}, shared with ${h(hhName)}. Open one and tap <b>Copy to our cookbook</b> to keep it here.</div>` : ''}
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
    const card = r => `
      <a class="item" href="#/recipe/${encodeURIComponent(r.id)}">
        ${r.images?.[0] ? `<img class="thumb" src="${r.images[0]}" alt="">` : `<div class="thumb">${h(r.title[0] || '?')}</div>`}
        <div>
          <h3>${h(r.title)}</h3>
          <div class="meta">${r.shared && r.householdName ? `<span class="tag event">${h(r.householdName)}</span>` : ''}${(r.categories || []).map(c => `<span class="tag">${h(c)}</span>`).join('')}${r.yield ? ` ${h(r.yield)}` : ''}</div>
          ${viaEvent.has(r.id) ? `<div>${viaEvent.get(r.id).map(n => `<span class="tag event">📅 ${h(n)}</span>`).join('')}</div>` : ''}
          ${r.status === 'pending' ? `<div><span class="tag wait">⏳ Waiting for approval${store.canEdit() && r.createdBy ? ' · ' + h(store.memberName(r.createdBy) || '') : ''}</span></div>` : ''}
        </div>
      </a>`;
    const waiting = shown.filter(r => r.status === 'pending');
    const rest = shown.filter(r => r.status !== 'pending');
    res.innerHTML = (waiting.length ? `<h4 class="listhead">${store.canEdit() ? `Waiting for your approval (${waiting.length})` : 'Your recipes waiting for approval'}</h4>${waiting.map(card).join('')}${rest.length ? '<h4 class="listhead">Recipes</h4>' : ''}` : '') + rest.map(card).join('');
  };
  draw();
  $('#q').addEventListener('input', e => { state.q = e.target.value; draw(); });
  $$('.seg button').forEach(b => b.addEventListener('click', () => { state.box = b.dataset.box; state.cat = 'All'; render(); }));
  $('#hhsw')?.addEventListener('click', switchCookbookDialog);
  $$('.chip').forEach(b => b.addEventListener('click', () => { state.cat = b.dataset.c; $$('.chip').forEach(x => x.classList.toggle('on', x === b)); draw(); }));
}

// ---------- Recipe page ----------
async function recipeView(id, { shared = false } = {}) {
  const r = shared ? await store.getSharedLinkRecipe(id) : await store.getRecipe(id);
  if (!r) {
    view.innerHTML = `<div class="empty">${shared && !store.cloud.configured ? 'This recipe isn’t on this device.' : 'Recipe not found.'}<br><a class="btn" href="#/">Back to recipes</a></div>`;
    return;
  }
  const back = recipeBack(id);
  const pending = r.status === 'pending';
  const mine = !!r.createdBy && r.createdBy === store.myId();
  const canModify = !shared && !r.shared && (store.canEdit() || (mine && pending));
  const readOnly = !canModify;
  const showUsed = !r.public && !pending;
  const events = showUsed ? (await store.listEventsForRecipe(r)).filter(ev => (ev.items || []).some(i => i.recipeId === id)) : [];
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
    <header class="top">${back ? `<a class="back" href="${h(back.href)}">‹ ${h(back.label)}</a>` : r.public && !store.cloud.session.household ? '<span class="brand-sm">Fork</span>' : '<a class="back" href="#/">‹ Recipes</a>'}${readOnly ? '' : `<a class="btn small ghost" href="#/edit/${encodeURIComponent(id)}">Edit</a>`}</header>
    ${r.shared && r.householdName ? `<div class="sub" style="margin:0 0 8px">From the <b>${h(r.householdName)}</b> cookbook</div>` : ''}
    ${pending ? (store.canEdit()
      ? `<div class="notice">⏳ <b>Waiting for approval.</b> Added by ${h(store.memberName(r.createdBy) || 'a contributor')}. Only editors can see it until it’s approved.
          <div class="row" style="margin-top:8px"><button class="btn small" id="approve">✓ Approve</button><button class="btn small danger" id="decline">Decline</button></div></div>`
      : `<div class="notice">⏳ <b>Waiting for approval.</b> The family can see it once an editor approves it. You can still edit it until then.</div>`) : ''}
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

    ${!showUsed || (r.shared && !events.length) ? '' : `
    <div class="section"><h4>Used at</h4>
      ${events.length ? events.map(ev => {
        const it = ev.items.find(i => i.recipeId === id);
        return `<a class="used" href="#/event/${encodeURIComponent(ev.id)}"><b>${h(ev.name)}</b> · ${h(fmtDate(ev.date))}${it.scale && it.scale !== 1 ? ` · ${fmt(it.scale)}× batch` : ''}${it.notes ? `<div class="note">${h(it.notes)}</div>` : ''}</a>`;
      }).join('') : '<div class="hint">Not logged at any events yet.</div>'}
    </div>`}
    ${r.shared && !r.public && store.cloud.session.incoming.includes(r.householdId) ? `<div class="actions"><button class="btn" id="copy">📥 Copy to our cookbook</button><button class="btn plain" id="share">🔗 Share / QR</button></div>` : ''}
    ${shared || r.shared ? '' : `
    <div class="actions">
      ${store.canEdit() && !pending ? '<button class="btn" id="addev">📅 Add to event</button>' : ''}
      ${store.isCloud() && store.canEdit() && store.cloud.session.households.length > 1 ? '<button class="btn plain" id="sendto">📤 Send to cookbook</button>' : ''}
      ${pending ? '' : '<button class="btn plain" id="share">🔗 Share / QR</button>'}
      <a class="btn plain" href="#/print/${encodeURIComponent(id)}">🖨 Print card</a>
      ${canModify ? '<button class="btn danger" id="del">Delete</button>' : ''}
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
  $('#copy')?.addEventListener('click', async () => {
    const b = $('#copy'); b.disabled = true; b.textContent = 'Copying…';
    const { id: _id, householdId, householdName, shared: _s, ...rest } = r;
    const copy = await store.saveRecipe({ ...rest, id: null, source: { ...(r.source || {}), copiedFrom: householdName } });
    toast('Copied to your cookbook');
    location.hash = `#/recipe/${encodeURIComponent(copy.id)}`;
  });
  $('#approve')?.addEventListener('click', async () => {
    await store.cloud.approveRecipe(id);
    toast('Approved — the whole family can see it now');
    render();
  });
  $('#decline')?.addEventListener('click', async () => {
    if (!confirm(`Decline “${r.title}”? It will be deleted.`)) return;
    await store.deleteRecipe(id);
    toast('Declined');
    location.hash = '#/';
  });
  if (shared) return;
  $('#del')?.addEventListener('click', async () => {
    if (!confirm(`Delete “${r.title}”? This also removes it from any events.`)) return;
    await store.deleteRecipe(id);
    toast('Recipe deleted');
    location.hash = '#/';
  });
  $('#sendto')?.addEventListener('click', () => {
    const c = store.cloud;
    const others = c.session.households.filter(x => x.id !== c.session.household.id);
    openDialog(`
      <h3>Send “${h(r.title)}” to…</h3>
      <div class="hint">A copy goes to that cookbook, noting it came from ${h(c.session.household.name)}. Where you’re a contributor, it waits for their approval.</div>
      <div class="picklist">${others.map(x => `<button class="pick" data-hh="${h(x.id)}">${h(x.name)}<small>You’re ${h(ROLE_LABEL[x.role] || x.role)}${x.role === 'contributor' ? ' — they’ll approve it' : ''}</small></button>`).join('')}</div>
      <div class="row" style="margin-top:12px"><button class="btn ghost" data-close>Cancel</button></div>`, d => {
      d.querySelectorAll('[data-hh]').forEach(b => b.addEventListener('click', async () => {
        d.querySelectorAll('[data-hh]').forEach(x => { x.disabled = true; });
        b.querySelector('small').textContent = 'Sending…';
        try {
          const res = await c.copyToHousehold(r, b.dataset.hh);
          const name = others.find(x => x.id === b.dataset.hh)?.name || 'that cookbook';
          d.close();
          toast(res.status === 'pending' ? `Sent to ${name} for approval` : `Copied to ${name}`);
        } catch (err) { d.close(); alert(err.message); }
      }));
    });
  });
  if ($('#share')) bindShare();
  if (!$('#addev')) return;

  function bindShare() { $('#share').addEventListener('click', () => {
    const url = shareUrl(id);
    openDialog(`
      <h3>Share “${h(r.title)}”</h3>
      <div class="qr">${qrSvg(url)}</div>
      <p class="hint">${store.cloud.configured ? 'Anyone who scans this or opens the link can see this recipe — no account needed.' : 'Until family sync is set up, links only open on devices that already have the recipe.'}</p>
      <div class="row">
        ${navigator.share ? '<button class="btn" id="nshare">Share…</button>' : ''}
        <button class="btn plain" id="copy">Copy link</button>
        <button class="btn ghost" data-close>Done</button>
      </div>`, d => {
      d.querySelector('#copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { prompt('Copy this link:', url); } });
      d.querySelector('#nshare')?.addEventListener('click', () => navigator.share({ title: r.title, url }).catch(() => {}));
    });
  }); }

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
  let draftNote = '';
  if (!r) {
    const d = state.pendingDraft;
    r = { title: '', categories: [], yield: '', ingredients: [], steps: [], notes: '', images: state.pendingImages.slice(), source: state.pendingSource || { type: 'card', from: '' } };
    if (d) {
      r = { ...r, title: d.title || '', categories: d.categories || [], yield: d.yield || '', ingredients: d.ingredients || [], steps: d.steps || [], notes: d.notes || '', source: { ...r.source, ...(d.source || {}) } };
      draftNote = `<div class="notice">✨ Filled in automatically — check it against ${r.images.length ? 'the photo' : 'the original'} before saving.${d.unclear?.length ? ` Couldn’t read clearly: <b>${d.unclear.map(h).join(', ')}</b> (marked [?]).` : ''}</div>`;
    }
    state.pendingImages = [];
    state.pendingSource = null;
    state.pendingDraft = null;
  }
  let images = (r.images || []).slice();
  const knownCats = [...new Set([...CATEGORY_SUGGESTIONS, ...all.flatMap(x => x.categories || [])])].sort();
  const src = r.source || { type: 'card' };

  view.innerHTML = `
    <header class="top"><a class="back" href="${id ? `#/recipe/${encodeURIComponent(id)}` : '#/'}">‹ Cancel</a><button class="btn small" id="save">Save</button></header>
    <h2 class="title">${id ? 'Edit recipe' : 'New recipe'}</h2>
    ${draftNote}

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
    const files = [...e.target.files];
    e.target.value = '';
    for (const f of files) images.push(await compressImage(f));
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
    toast(rec.status === 'pending' && !store.canEdit() ? 'Sent for approval' : 'Saved');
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
    const canRead = store.isCloud();
    $('#next').innerHTML = shots.length ? `
      ${canRead ? '' : '<div class="notice">Automatic reading works once you’re signed in to a family cookbook. For now you can type the recipe in yourself — the photo stays on screen while you type.</div>'}
      <button class="btn wide" id="read" ${canRead ? '' : 'disabled'}>✨ Read card</button>
      <div class="hint" id="readstat" style="text-align:center;margin-top:6px"></div>
      <button class="btn wide plain" id="type" style="margin-top:10px">Type it in myself →</button>` : '';
    $('#type')?.addEventListener('click', () => { state.pendingImages = shots.slice(); location.hash = '#/new'; });
    $('#read')?.addEventListener('click', async () => {
      const b = $('#read'); b.disabled = true; b.textContent = 'Reading card…';
      $('#readstat').textContent = 'This usually takes 10–20 seconds.';
      try {
        const cats = await knownCategories();
        state.pendingDraft = await store.cloud.readCard(shots, cats);
        state.pendingImages = shots.slice();
        location.hash = '#/new';
      } catch (err) {
        b.disabled = false; b.textContent = '✨ Try again';
        $('#readstat').innerHTML = `<span style="color:#a22">${h(err.message)}</span>`;
      }
    });
  };
  const add = async files => {
    for (const f of files) {
      try { shots.push(await compressImage(f)); } catch (err) { toast(err.message); }
    }
    state.pendingImages = shots.slice();
    draw();
  };
  $('#cam').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; add(files); });
  $('#lib').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; add(files); });
  draw();
}

// ---------- Import from link ----------
async function importView() {
  view.innerHTML = `
    <header class="top"><a class="back" href="#/scan">‹ Scan</a></header>
    <h2 class="title">Add from a link</h2>
    <p class="sub">Paste a recipe page’s address. Fork keeps the link, site and author with the recipe.</p>
    <input type="url" id="url" placeholder="https://www.example.com/best-chili" inputmode="url">
    ${store.isCloud() ? '' : '<div class="notice">Automatic import works once you’re signed in to a family cookbook. For now Fork saves the link details and you add the recipe text.</div>'}
    <button class="btn wide" id="go">${store.isCloud() ? '✨ Import recipe' : 'Continue →'}</button>
    <div class="hint" id="stat" style="text-align:center;margin-top:6px"></div>`;
  $('#go').addEventListener('click', async () => {
    const url = $('#url').value.trim();
    let site = '';
    try { site = new URL(url).hostname.replace(/^www\./, ''); } catch { toast('That doesn’t look like a web address'); return; }
    state.pendingSource = { type: 'url', url, site, author: '' };
    state.pendingImages = [];
    if (store.isCloud()) {
      const b = $('#go'); b.disabled = true; b.textContent = 'Importing…';
      try {
        state.pendingDraft = await store.cloud.importUrl(url, await knownCategories());
      } catch (err) {
        b.disabled = false; b.textContent = '✨ Try again';
        $('#stat').innerHTML = `<span style="color:#a22">${h(err.message)}</span> <a href="#/new">Type it in instead</a>`;
        return;
      }
    }
    location.hash = '#/new';
  });
}

// ---------- Events ----------
async function eventsView() {
  const [events, recipes] = await Promise.all([store.listEvents(), store.listRecipes()]);
  const byId = Object.fromEntries(recipes.map(r => [r.id, r]));
  view.innerHTML = `
    <header class="top"><h1>Events</h1>${store.canEdit() ? '<button class="btn small" id="new">+ New</button>' : ''}</header>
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
  $('#new')?.addEventListener('click', () => editEventDialog(null));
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
  const ro = !store.canEdit();
  const dis = ro ? 'disabled' : '';

  view.innerHTML = `
    <header class="top"><a class="back" href="#/events">‹ Events</a>${ro ? '' : '<button class="btn small ghost" id="edit">Edit</button>'}</header>
    <h2 class="title">${h(ev.name)}</h2>
    <div class="yield">${h(fmtDate(ev.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</div>
    <a class="btn plain small" href="#/event/${encodeURIComponent(id)}/menu" style="margin:6px 0 4px">📜 Menu card</a>
    <div class="section"><h4>Event notes</h4><textarea id="evnotes" ${ro ? 'readonly' : ''} placeholder="Guest count, what worked, what to change…">${h(ev.notes)}</textarea></div>
    <div class="section"><h4>Recipes made</h4>
      ${(ev.items || []).length ? ev.items.map((it, i) => {
        const r = byId[it.recipeId];
        const sc = scales.includes(it.scale) ? scales : [...scales, it.scale].sort((a, b) => a - b);
        return `<div class="evrec">
          <div class="row"><a href="#/recipe/${encodeURIComponent(it.recipeId)}"><b>${h(r?.title || 'Deleted recipe')}</b></a>
            ${ro ? '' : `<button class="btn small danger" data-rm="${i}">Remove</button>`}</div>
          <div class="row" style="margin-top:6px"><span class="hint">Batch size</span>
            <select data-sc="${i}" ${dis}>${sc.map(s => `<option value="${s}" ${s === (it.scale || 1) ? 'selected' : ''}>${s === 0.5 ? '½' : fmt(s)}×</option>`).join('')}</select></div>
          <textarea data-note="${i}" ${ro ? 'readonly' : ''} placeholder="Notes about this recipe at this event…">${h(it.notes)}</textarea>
        </div>`;
      }).join('') : '<div class="hint">No recipes logged yet.</div>'}
      ${ro ? '' : '<button class="btn wide" id="add" style="margin-top:12px">+ Add a recipe</button>'}
    </div>
    ${ro ? '' : '<button class="btn danger wide" id="del">Delete event</button>'}`;
  if (ro) return;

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
    const avail = recipes.filter(r => !used.has(r.id) && r.status !== 'pending');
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
  const r = (await store.getRecipe(id)) || (await store.getSharedLinkRecipe(id));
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
  document.getElementById('pagesize').textContent = '@page { size: 6in 4in; margin: 0; }';
  $('#print').addEventListener('click', () => window.print());
}

// ---------- More ----------
async function moreView() {
  const cloudOn = store.isCloud();
  const c = store.cloud;
  const [recipes, events] = await Promise.all([store.listRecipes(), store.listEvents()]);
  const localData = cloudOn ? await store.local.exportAll() : null;
  const localMine = localData ? localData.recipes.filter(r => !r.sample).length : 0;
  const samples = cloudOn ? 0 : recipes.filter(r => r.sample).length + events.filter(e => e.sample).length;
  const fam = cloudOn ? await c.familyInfo() : null;
  const isOwner = c.session.member?.role === 'owner';

  view.innerHTML = `
    <header class="top"><h1>More</h1><a class="btn small plain" href="#/help">Help &amp; FAQ</a></header>
    ${cloudOn ? `
    <div class="section"><div class="row" style="justify-content:space-between"><h4 style="margin:0">${h(c.session.household.name)}</h4>${isOwner ? '<button class="btn ghost small" id="rename">Rename</button>' : ''}</div>
      <div>${recipes.length} recipes · ${events.length} events</div>
      <div class="hint">Signed in as ${h(c.myName() || c.session.user.email)} (${h(c.session.user.email)})</div>
      <div class="hint">Your role: <b>${ROLE_LABEL[c.session.member?.role] || 'Member'}</b></div>
      ${c.session.households.length > 1 ? `<label class="f">Cookbook</label><select id="switchhh">${c.session.households.map(x => `<option value="${h(x.id)}" ${x.id === c.session.household.id ? 'selected' : ''}>${h(x.name)} (${ROLE_LABEL[x.role] || x.role})</option>`).join('')}</select>` : ''}
      <label class="f">People</label>
      ${fam.members.map(m => `<div class="row sharerow"><span>${h(m.display_name || 'Member')}</span>
        ${isOwner && m.role !== 'owner'
          ? `<select data-role="${h(m.user_id)}" style="width:auto;padding:6px 8px"><option value="editor" ${m.role === 'editor' ? 'selected' : ''}>Editor</option><option value="contributor" ${m.role === 'contributor' ? 'selected' : ''}>Contributor</option></select>`
          : `<span class="tag">${ROLE_LABEL[m.role] || m.role}</span>`}</div>`).join('')}
      <div class="hint"><b>Editors</b> can add, change and delete any recipe or event, and approve new recipes. <b>Contributors</b> can see everything and add recipes, but their recipes wait for approval and they can’t change anyone else’s.</div>
      ${c.canEdit() ? `
      <label class="f">Invite codes</label>
      <div class="coderow"><span>Editor</span><span class="code">${h(fam.inviteCode)}</span>
        <span class="cbtns"><button class="btn plain small" data-cp="${h(fam.inviteCode)}">Copy code</button><button class="btn plain small" data-cp="${h(inviteLink(fam.inviteCode))}">Copy link</button>${isOwner ? '<button class="btn ghost small" data-new="editor">New code</button>' : ''}</span></div>
      <div class="coderow"><span>Contributor</span><span class="code">${h(fam.contributorCode)}</span>
        <span class="cbtns"><button class="btn plain small" data-cp="${h(fam.contributorCode)}">Copy code</button><button class="btn plain small" data-cp="${h(inviteLink(fam.contributorCode))}">Copy link</button>${isOwner ? '<button class="btn ghost small" data-new="contributor">New code</button>' : ''}</span></div>
      <div class="hint">Send the <b>link</b>: tapping it signs them up and adds them in one go. Or send the <b>code</b> to type in. Give editor ones only to people you trust to change recipes.</div>` : ''}
    </div>

    ${c.canEdit() ? `<div class="section"><h4>Share with other families</h4>
      <div>Our family code: <span class="code">${h(fam.shareCode)}</span> <button class="btn plain small" id="cpshare">Copy</button></div>
      <div class="hint">Give this to another family so they can share <i>their</i> cookbook with you. It doesn’t let them see yours.</div>
      <label class="f">Share our cookbook with a family</label>
      <div class="row"><input type="text" id="their" placeholder="Their family code" style="flex:1;text-transform:uppercase" maxlength="6" autocapitalize="characters">
        <button class="btn small" id="doshare">Share</button></div>
      <label class="toggle"><input type="checkbox" id="withnotes"> Include our event notes</label>
      ${fam.outgoing.length ? `<label class="f">We share with</label>${fam.outgoing.map(s => `
        <div class="row sharerow"><b>${h(s.to?.name || 'Family')}</b>
          <label class="toggle" style="margin:0"><input type="checkbox" data-notes="${h(s.to_household)}" ${s.include_notes ? 'checked' : ''}> event notes</label>
          <button class="btn danger small" data-unshare="${h(s.to_household)}">Stop</button></div>`).join('')}` : ''}
      ${fam.incoming.length ? `<label class="f">Shared with us</label>${fam.incoming.map(s => `
        <div class="row sharerow"><b>${h(s.from?.name || 'Family')}</b>${s.include_notes ? ' <span class="tag">with event notes</span>' : ''}
          <button class="btn danger small" data-hide="${h(s.from_household)}">Remove</button></div>`).join('')}` : ''}
    </div>` : ''}

    ${localMine && c.canEdit() ? `<div class="section"><h4>Recipes on this phone</h4>
      <div>${localMine} recipe${localMine === 1 ? '' : 's'} saved on this phone before family sync.</div>
      <button class="btn small" id="migrate" style="margin-top:8px">Move them into ${h(c.session.household.name)}</button>
      <div class="hint" id="migstat"></div></div>` : ''}

    <div class="section"><h4>Your cookbooks</h4>
      <div class="hint">One account can be in several cookbooks — for example your own, plus one you contribute to. Switch between them here or at the top of this page.</div>
      ${c.session.households.map(x => `<div class="row sharerow"><span>${h(x.name)}${x.id === c.session.household.id ? ' <span class="tag">open now</span>' : ''}</span>
        <span class="row"><span class="tag">${ROLE_LABEL[x.role] || x.role}</span>${x.id === c.session.household.id ? '' : `<button class="btn plain small" data-open="${h(x.id)}">Open</button>`}</span></div>`).join('')}
      <label class="f">Start a new cookbook</label>
      <div class="row"><input type="text" id="newhh" placeholder="e.g. Smith Family" style="flex:1"><button class="btn small" id="mkhh">Create</button></div>
      <label class="f">Join another cookbook</label>
      <div class="row"><input type="text" id="joinhh" placeholder="Invite code" maxlength="6" autocapitalize="characters" style="flex:1;text-transform:uppercase"><button class="btn small" id="jnhh">Join</button></div>
    </div>

    <div class="section"><h4>Card reader this month</h4>
      <div id="usage" class="hint">Checking…</div>
    </div>
    ${c.session.isAdmin ? `<div class="section"><h4>Card reader · all cookbooks</h4>
      <div class="hint" style="margin-bottom:6px">You’re Fork’s administrator: these reads use your Anthropic API key. Leave a limit empty for no limit.</div>
      <div id="usageall" class="hint">Checking…</div>
    </div>` : ''}

    <div class="section"><h4>Photo storage</h4>
      <div id="gauge" class="hint">Checking…</div>
    </div>
    ` : `
    <div class="section"><h4>Your recipe box</h4>
      <div>${recipes.length} recipes · ${events.length} events</div>
      <div class="hint">Stored on this device only.</div>
    </div>`}

    <div class="section"><h4>Backup</h4>
      <div class="row">
        <button class="btn plain small" id="exp">Download backup</button>
        ${cloudOn ? '' : '<label class="btn plain small"><input type="file" id="imp" accept="application/json,.json" hidden>Restore backup</label>'}
      </div>
      <div class="hint">A copy of every recipe and event as a file${cloudOn ? ' (photos stay linked online)' : ', including card photos'}.</div>
    </div>
    ${samples ? `<div class="section"><h4>Sample content</h4><button class="btn danger small" id="nosamp">Remove sample recipes &amp; event</button></div>` : ''}
    <div class="section"><h4>Add Fork to your Home Screen</h4>
      <div class="hint">In Safari, tap the Share button, then “Add to Home Screen.”${cloudOn ? ' You’ll sign in once more inside the Home Screen app.' : ''}</div>
    </div>
    ${cloudOn ? '<button class="btn plain wide" id="signout">Sign out</button>' : ''}
    <p class="hint" style="text-align:center">Fork · version 0.9</p>`;

  const copy = async t => { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { prompt('Copy:', t); } };
  $('#exp').addEventListener('click', async () => {
    const data = await store.exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fork-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('#imp')?.addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const res = await store.local.importAll(JSON.parse(await file.text()));
      toast(`Restored ${res.recipes} recipes and ${res.events} events`);
      render();
    } catch (err) { alert(err.message); }
  });
  $('#nosamp')?.addEventListener('click', async () => {
    if (!confirm('Remove the sample recipes and sample event?')) return;
    await store.local.removeSamples();
    toast('Samples removed');
    render();
  });
  if (!cloudOn) return;

  $('#rename')?.addEventListener('click', async () => {
    const name = (prompt('New name for this cookbook:', c.session.household.name) || '').trim();
    if (!name || name === c.session.household.name) return;
    try { await c.renameHousehold(name); toast('Cookbook renamed'); render(); } catch (err) { alert(err.message); }
  });
  $$('[data-cp]').forEach(b => b.addEventListener('click', () => copy(b.dataset.cp)));
  $('#cpshare')?.addEventListener('click', () => copy(fam.shareCode));
  $$('[data-new]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Make a new code? The old one stops working. People already in the cookbook stay.')) return;
    await c.newInviteCode(b.dataset.new);
    render();
  }));
  $$('[data-role]').forEach(sel => sel.addEventListener('change', async () => {
    try { await c.setMemberRole(sel.dataset.role, sel.value); toast('Role updated'); } catch (err) { alert(err.message); render(); }
  }));
  $$('[data-open]').forEach(b => b.addEventListener('click', async () => { await c.switchHousehold(b.dataset.open); state.box = 'ours'; toast('Switched cookbook'); location.hash = '#/'; }));
  $('#mkhh').addEventListener('click', async () => {
    const n = $('#newhh').value.trim(); if (!n) return $('#newhh').focus();
    try { await c.createHousehold(n); state.box = 'ours'; toast(`Created ${n}`); location.hash = '#/'; } catch (err) { alert(err.message); }
  });
  $('#jnhh').addEventListener('click', async () => {
    const code = $('#joinhh').value.trim(); if (!code) return $('#joinhh').focus();
    try { await c.joinHousehold(code); state.box = 'ours'; toast(`Joined ${c.session.household.name}`); location.hash = '#/'; } catch (err) { alert(err.message); }
  });
  $('#switchhh')?.addEventListener('change', async e => { await c.switchHousehold(e.target.value); state.box = 'ours'; toast('Switched cookbook'); render(); });
  $('#doshare')?.addEventListener('click', async () => {
    const code = $('#their').value.trim();
    if (!code) return;
    try { const name = await c.shareWith(code, $('#withnotes').checked); toast(`Now sharing with ${name}`); render(); }
    catch (err) { alert(err.message); }
  });
  $$('[data-notes]').forEach(cb => cb.addEventListener('change', async () => { await c.setShareNotes(cb.dataset.notes, cb.checked); toast('Saved'); }));
  $$('[data-unshare]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Stop sharing your cookbook with this family?')) return;
    await c.removeShare(c.session.household.id, b.dataset.unshare); render();
  }));
  $$('[data-hide]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Remove this family’s cookbook from yours? They would need to share it again.')) return;
    await c.removeShare(b.dataset.hide, c.session.household.id); render();
  }));
  $('#migrate')?.addEventListener('click', async () => {
    const b = $('#migrate'); b.disabled = true;
    try {
      const res = await c.importFromDevice(localData, (n, t) => { $('#migstat').textContent = `Moving ${n} of ${t}…`; });
      await store.local.clearAll();
      toast(`Moved ${res.recipes} recipes and ${res.events} events`);
      render();
    } catch (err) { b.disabled = false; alert('Stopped: ' + err.message + '\nNothing on this phone was deleted. Try again.'); }
  });
  $('#signout')?.addEventListener('click', async () => { await c.signOut(); location.hash = '#/'; render(); });
  c.readerUsage().then(u => {
    const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
    $('#usage').innerHTML = `<div class="usage-big">${n(u.cards, 'card read', 'cards read')}</div>
      <div>${n(u.links, 'link imported', 'links imported')}${u.links ? ` (${u.linksClaude} needed Claude)` : ''}</div>
      <div>${u.limit === null || u.limit === undefined ? 'No monthly limit' : `Limit: ${u.limit} Claude reads a month · ${Math.max(0, u.limit - u.cards - u.linksClaude)} left`}</div>`;
  }).catch(() => { $('#usage').textContent = 'Not available yet. Run the usage update (004_usage.sql) in Supabase.'; });
  if (c.session.isAdmin) c.readerUsageAll().then(rows => {
    const total = rows.reduce((a, r) => a + Number(r.month_claude), 0);
    $('#usageall').innerHTML = `<div class="usage-big">${total} Claude read${total === 1 ? '' : 's'} this month, all cookbooks</div>
      <table class="ut"><thead><tr><th scope="col">Cookbook</th><th scope="col">This month</th><th scope="col">Last month</th><th scope="col">Limit</th></tr></thead><tbody>
      ${rows.map(r => `<tr><th scope="row">${h(r.name)}</th><td>${r.month_claude}</td><td>${r.last_month_claude}</td>
        <td><input type="number" min="0" inputmode="numeric" placeholder="None" value="${r.limit ?? ''}" data-lim="${h(r.id)}" aria-label="Monthly limit for ${h(r.name)}"></td></tr>`).join('')}
      </tbody></table>`;
    $$('[data-lim]').forEach(inp => inp.addEventListener('change', async () => {
      const v = inp.value.trim() === '' ? null : Math.max(0, parseInt(inp.value, 10) || 0);
      try { await c.setReaderLimit(inp.dataset.lim, v); toast(v === null ? 'Limit removed' : `Limit set to ${v} a month`); } catch (err) { alert(err.message); }
    }));
  }).catch(() => { $('#usageall').textContent = 'Not available yet.'; });
  c.photoStorageMb().then(mb => {
    const pct = Math.min(100, (mb / 1024) * 100);
    $('#gauge').innerHTML = `<div class="bar"><span style="width:${pct.toFixed(1)}%"></span></div>${mb} MB of 1,024 MB free-plan photo storage used (all families).`;
  }).catch(() => { $('#gauge').textContent = 'Not available.'; });
}

// ---------- Sign in / family setup ----------
function authView() {
  let mode = 'signin';
  const draw = () => {
    view.innerHTML = `
      <div class="welcome">
        <img src="icons/icon-192.png" alt="" width="88" height="88">
        <h1 class="brand">Fork</h1>
        <p class="sub">The family recipe box.</p>
      </div>
      ${pendingJoin() ? '<div class="notice">You’ve been invited to a family cookbook. Create an account, or sign in if you have one, and you’ll be added automatically.</div>' : ''}
      <div class="seg"><button data-m="signin" class="${mode === 'signin' ? 'on' : ''}">Sign in</button><button data-m="signup" class="${mode === 'signup' ? 'on' : ''}">Create account</button></div>
      <form id="auth">
        ${mode === 'signup' ? '<label class="f">Your name</label><input type="text" id="name" autocomplete="name" required placeholder="Mark">' : ''}
        <label class="f">Email</label><input type="email" id="email" autocomplete="email" required inputmode="email" autocapitalize="off">
        <label class="f">Password</label><input type="password" id="pw" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" required minlength="6">
        ${mode === 'signup' ? '<div class="hint">At least 6 characters.</div>' : '<div class="hint">Forgot your password? Ask whoever set up Fork for your family to reset it.</div>'}
        <button class="btn wide" style="margin-top:16px" type="submit">${mode === 'signup' ? 'Create account' : 'Sign in'}</button>
        <div class="hint" id="err" style="color:#a22"></div>
      </form>
      <p style="text-align:center;margin-top:18px"><a href="#/help">New to Fork? Read the FAQ</a></p>`;
    $$('.seg button').forEach(b => b.addEventListener('click', () => { mode = b.dataset.m; draw(); }));
    $('#auth').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('#auth button[type=submit]'); btn.disabled = true;
      try {
        if (mode === 'signup') await store.cloud.signUp($('#email').value.trim(), $('#pw').value, $('#name').value.trim());
        else await store.cloud.signIn($('#email').value.trim(), $('#pw').value);
        render();
      } catch (err) { $('#err').textContent = err.message; btn.disabled = false; }
    });
  };
  draw();
}

const pendingJoin = () => { try { return localStorage.getItem('fork.join'); } catch { return null; } };
const inviteLink = code => `${location.origin}${location.pathname}#/join/${code}`;

// Someone tapped an invite link: join that cookbook as soon as they're signed in.
async function joinFromLink() {
  const c = store.cloud;
  const code = pendingJoin();
  try { localStorage.removeItem('fork.join'); } catch { /* ignore */ }
  if (!code) { location.hash = '#/'; return; }
  view.innerHTML = '<div class="empty">Joining the cookbook…</div>';
  try {
    await c.joinHousehold(code);
    state.box = 'ours';
    toast(`Welcome to ${c.session.household.name}!`);
  } catch (err) {
    alert(`That invite link didn’t work: ${err.message}. Ask for a new link or code.`);
  }
  if (location.hash === '#/') render(); else location.hash = '#/';
}

function householdView() {
  const c = store.cloud;
  view.innerHTML = `
    <div class="welcome"><h1 class="brand">Welcome${c.myName() ? ', ' + h(c.myName()) : ''}!</h1>
      <p class="sub">Join your family’s cookbook, or start a new one.</p></div>
    <div class="section"><h4>Join with an invite code</h4>
      <div class="hint" style="margin-bottom:8px">Ask the cookbook’s owner for an editor or contributor code.</div>
      <input type="text" id="code" placeholder="6-letter code" maxlength="6" autocapitalize="characters" style="text-transform:uppercase">
      <button class="btn wide" id="join" style="margin-top:10px">Join</button></div>
    <div class="section"><h4>Start a new family cookbook</h4>
      <input type="text" id="hh" placeholder="e.g. Heinig Family">
      <button class="btn plain wide" id="create" style="margin-top:10px">Create</button></div>
    <div class="hint" id="err" style="color:#a22"></div>
    <div class="row" style="margin-top:20px;justify-content:space-between"><button class="btn ghost small" id="out">Sign out</button><a href="#/help">Help &amp; FAQ</a></div>`;
  const go = async fn => { try { await fn(); location.hash = '#/'; render(); } catch (err) { $('#err').textContent = err.message; } };
  $('#join').addEventListener('click', () => go(() => c.joinHousehold($('#code').value)));
  $('#create').addEventListener('click', () => { const n = $('#hh').value.trim(); if (!n) return $('#hh').focus(); go(() => c.createHousehold(n)); });
  $('#out').addEventListener('click', async () => { await c.signOut(); render(); });
}

// ---------- Menus ----------
const CAT_ORDER = ['Appetizers', 'Soups', 'Salads', 'Breads', 'Breakfast', 'Main Dishes', 'Casseroles', 'Sides', 'Desserts', 'Cakes', 'Pies', 'Cookies', 'Bars', 'Candy', 'Drinks', 'Holidays', 'Parties'];
const MENU_OTHER = 'From Our Kitchen';
const MENU_REFRESH_MS = 60000;

// One section per category; a recipe appears once, under its first category in menu order.
function menuGroups(recipes, keepOrder = false) {
  const groups = new Map();
  for (const r of recipes) {
    const cats = r.categories || [];
    const cat = CAT_ORDER.find(c => cats.includes(c)) || cats[0] || MENU_OTHER;
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(r);
  }
  const rank = c => { const i = CAT_ORDER.indexOf(c); return i >= 0 ? i : c === MENU_OTHER ? 999 : 500; };
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([cat, rs]) => [cat, keepOrder ? rs : rs.slice().sort((a, b) => a.title.localeCompare(b.title))]);
}

function menuCard({ kicker, title, sub, recipes, keepOrder, linkFor, qrUrl, qrLabel, empty }) {
  const groups = menuGroups(recipes, keepOrder);
  return `
    <article class="menu">
      ${kicker ? `<div class="mk">${h(kicker)}</div>` : ''}
      <h1>${h(title)}</h1>
      ${sub ? `<div class="msub">${h(sub)}</div>` : ''}
      <div class="orn">✦ ✦ ✦</div>
      ${groups.length ? groups.map(([cat, rs]) => `
        <section>
          <h2>${h(cat)}</h2>
          ${rs.map(r => `<a class="dish" href="${linkFor(r)}"><span class="dn">${h(r.title)}</span><span class="lead"></span><span class="dy">${h(r.yield || '')}</span></a>`).join('')}
        </section>`).join('') : `<p class="hint">${h(empty)}</p>`}
      ${qrUrl ? `<div class="mqr">${qrSvg(qrUrl)}<div>${h(qrLabel)}</div></div>` : ''}
      <div class="mfoot">Fork · updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
    </article>`;
}

function menuTools({ shareUrl, shareTitle, extra = '' }) {
  return `
    <div class="menutools noprint">
      ${extra}
      <div class="row">
        ${shareUrl ? '<button class="btn small plain" id="mshare">🔗 Share / QR</button>' : ''}
        <button class="btn small plain" id="mprint">🖨 Print</button>
        <button class="btn small plain" id="mdisplay">${document.body.classList.contains('display') ? '✕ Exit display' : '📺 Display mode'}</button>
      </div>
    </div>`;
}

let wakeLock = null;
function bindMenuTools({ shareUrl, shareTitle, again }) {
  document.getElementById('pagesize').textContent = '@page { size: letter; margin: 0.5in; }';
  $('#mprint')?.addEventListener('click', () => window.print());
  $('#mdisplay')?.addEventListener('click', async () => {
    const on = document.body.classList.toggle('display');
    try {
      if (on) { await document.documentElement.requestFullscreen?.(); wakeLock = await navigator.wakeLock?.request('screen'); }
      else { if (document.fullscreenElement) await document.exitFullscreen(); await wakeLock?.release(); wakeLock = null; }
    } catch { /* fullscreen / wake lock not available on this device */ }
    $('#mdisplay').textContent = on ? '✕ Exit display' : '📺 Display mode';
  });
  $('#mshare')?.addEventListener('click', () => {
    openDialog(`
      <h3>Share “${h(shareTitle)}”</h3>
      <div class="qr">${qrSvg(shareUrl)}</div>
      <p class="hint">Anyone with this link or QR code can see the menu and open the recipes on it. It always shows the latest version.</p>
      <div class="row">
        ${navigator.share ? '<button class="btn" id="nshare">Share…</button>' : ''}
        <button class="btn plain" id="copy">Copy link</button>
        <button class="btn ghost" data-close>Done</button>
      </div>`, d => {
      d.querySelector('#copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(shareUrl); toast('Link copied'); } catch { prompt('Copy this link:', shareUrl); } });
      d.querySelector('#nshare')?.addEventListener('click', () => navigator.share({ title: shareTitle, url: shareUrl }).catch(() => {}));
    });
  });
  // Keep the menu current while it's on screen (e.g. on a tablet at a party).
  const here = location.hash;
  state.menuTimer = setInterval(() => { if (location.hash === here && !dlg.open) again(); }, MENU_REFRESH_MS);
}

const appUrl = hash => `${location.origin}${location.pathname}${hash}`;

async function cookbookMenuView(publicHid) {
  const c = store.cloud;
  let name, recipes, hid;
  if (publicHid) {
    const data = await c.getPublicMenu(publicHid);
    if (!data) { view.innerHTML = '<div class="empty">This menu isn’t shared right now.</div>'; return; }
    name = data.name; recipes = data.recipes || []; hid = publicHid;
  } else {
    recipes = (await store.listRecipes()).filter(r => r.status !== 'pending');
    name = store.isCloud() ? c.session.household.name : 'Our Family';
    hid = store.isCloud() ? c.session.household.id : null;
  }
  const isPub = !!publicHid;
  const linkOn = store.isCloud() && c.session.household?.menu_public;
  const shareUrl = hid && (isPub || linkOn) ? appUrl(`#/m/${hid}`) : null;
  const ownerToggle = !isPub && store.isCloud() && c.isOwner()
    ? `<label class="toggle"><input type="checkbox" id="mpub" ${linkOn ? 'checked' : ''}> Anyone with the link can see this menu</label>` : '';
  const hint = !isPub && store.isCloud() && !linkOn && !c.isOwner() ? '<div class="hint">The owner can turn on a public link for this menu.</div>' : '';

  view.innerHTML = `
    ${isPub && !c.session.household ? '' : '<header class="top noprint"><a class="back" href="#/">‹ Recipes</a></header>'}
    ${menuTools({ shareUrl, shareTitle: `${name} menu`, extra: ownerToggle + hint })}
    ${menuCard({
      kicker: 'From the kitchen of', title: name, recipes,
      linkFor: r => isPub ? `#/r/${encodeURIComponent(r.id)}` : `#/recipe/${encodeURIComponent(r.id)}`,
      qrUrl: shareUrl, qrLabel: 'Scan for our recipes', empty: 'No recipes yet.',
    })}`;
  bindMenuTools({ shareUrl, shareTitle: `${name} menu`, again: () => cookbookMenuView(publicHid) });
  $('#mpub')?.addEventListener('change', async e => {
    try { await c.setMenuPublic(e.target.checked); toast(e.target.checked ? 'Menu link is on' : 'Menu link is off'); cookbookMenuView(); }
    catch (err) { alert(err.message); e.target.checked = !e.target.checked; }
  });
}

async function eventMenuView(id, { pub = false } = {}) {
  let ev, recipes, family;
  if (pub) {
    const data = await store.cloud.getPublicEventMenu(id);
    if (!data) { view.innerHTML = '<div class="empty">This menu wasn’t found.</div>'; return; }
    ev = { name: data.name, date: data.date || '' }; recipes = data.recipes || []; family = data.household_name;
  } else {
    const [e, all] = await Promise.all([store.getEvent(id), store.listRecipes()]);
    if (!e) { view.innerHTML = '<div class="empty">Event not found.</div>'; return; }
    const byId = Object.fromEntries(all.map(r => [r.id, r]));
    ev = e; recipes = (e.items || []).map(i => byId[i.recipeId]).filter(r => r && r.status !== 'pending');
    family = store.isCloud() ? store.cloud.session.household.name : '';
  }
  const shareUrl = store.cloud.configured && (pub || store.isCloud()) ? appUrl(`#/em/${id}`) : null;
  const sub = [fmtDate(ev.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), family ? `Hosted by the ${family.replace(/^the\s+/i, '')}` : ''].filter(Boolean).join(' · ');

  view.innerHTML = `
    ${pub && !store.cloud.session.household ? '' : `<header class="top noprint"><a class="back" href="#/event/${encodeURIComponent(id)}">‹ Event</a></header>`}
    ${menuTools({ shareUrl, shareTitle: ev.name })}
    ${menuCard({
      kicker: 'Menu', title: ev.name, sub, recipes, keepOrder: true,
      linkFor: r => pub ? `#/r/${encodeURIComponent(r.id)}` : `#/recipe/${encodeURIComponent(r.id)}`,
      qrUrl: shareUrl, qrLabel: 'Scan for the recipes', empty: 'No dishes added yet.',
    })}`;
  bindMenuTools({ shareUrl, shareTitle: ev.name, again: () => eventMenuView(id, { pub }) });
}

// ---------- Help & FAQ ----------
const FAQ = [
  ['Getting started', [
    ['What is Fork?', 'Fork is our family’s recipe box. It holds old recipe cards that have been scanned in, recipes saved from websites, and notes about what we made for family events.'],
    ['How do I get in?', 'If your invite email has a link, just tap it, create an account (or sign in), and you’re added automatically. Otherwise, your invite code comes by email from the person who invited you. It’s 6 letters and numbers, like K7Q2XM. In Fork, tap “Create account” and enter your name, email and a password. Then type the code from that email under “Join with an invite code” and tap Join. Can’t find the email? Check your spam or junk folder, or ask the person who invited you to send it again.'],
    ['Can I put Fork on my Home Screen?', 'Yes. In Safari, tap the Share button, then “Add to Home Screen.” Open it from the new icon and sign in once more. After that it stays signed in.'],
    ['I forgot my password.', 'Ask the person who runs your cookbook. They’ll reset your account, and then you sign up again with the same email and rejoin with the code. Recipes you added stay in the cookbook.'],
    ['What do the roles mean?', 'Editors can add, change and delete any recipe or event, and approve new recipes. Contributors can see everything and add recipes, but an editor approves them first. Your role is shown on the More tab.'],
  ]],
  ['Ways to add recipes', [
    ['What are the ways to add a recipe?', 'There are four: scan a recipe card, bring one in from a website link, type it in yourself, or copy one from a family cookbook that’s shared with yours. Each is explained below.'],
    ['Scan a recipe card', 'Tap Scan, then “Take a photo.” Lay the card flat in good light and fill the screen with it. If the recipe continues on the back, take a second photo. Tap “Read card” and wait 10–20 seconds. Fork fills in the name, ingredients, directions and notes, and keeps the photo with the recipe.'],
    ['Use a photo I already have', 'On the Scan screen, tap “Choose from Photos” and pick the picture of the card, then tap “Read card.” This works for pictures someone texted or emailed you too, once they’re saved to your Photos.'],
    ['Add a recipe from a website', 'Copy the web page’s address. In Fork, tap Scan › “From a link,” paste it, and tap “Import recipe.” Fork pulls in the recipe and keeps the website’s name, the author and the link with it, so you can always find the original.'],
    ['Type a recipe in myself', 'Tap “+ New” on the Recipes screen. Put one ingredient per line, amount first, like “2 cups flour.” A line ending in a colon, like “Frosting:”, becomes a heading. Put one step per line in Directions. You can also add a photo of the card here.'],
    ['Send one of my recipes to another cookbook', 'If you belong to more than one cookbook, open the recipe in your own cookbook and tap “Send to cookbook,” then pick where it should go. A copy is added there, noting where it came from. If you’re a contributor in that cookbook, it waits for their approval first.'],
    ['Copy a recipe from another family', 'If another family shares their cookbook with yours, their recipes show under “Shared with us” on the Recipes screen. Open one and tap “Copy to our cookbook.” The copy notes which cookbook it came from.'],
    ['What should I check before saving?', 'Compare what Fork filled in with the card or page, especially amounts and oven temperatures. Words Fork couldn’t read are marked [?] and listed in a yellow note at the top, so fix those first. You can edit a recipe any time after saving.'],
    ['Tips for the best scans', 'Use daylight or a bright room, and avoid shadows and glare on shiny cards. Hold the phone straight above the card, not at an angle. Faded pencil reads better if you photograph it close up. One recipe per photo works best.'],
  ]],
  ['Recipes', [
    ['Why does my recipe say “Waiting for approval”?', 'If you’re a contributor, an editor looks at new recipes before the whole family sees them. Until then only you and the editors can see it, and you can still edit it.'],
    ['Can I change someone else’s recipe?', 'Only editors can. If you spot a mistake, let one of them know.'],
    ['How do I make a bigger or smaller batch?', 'Open the recipe and tap ½×, 1.5×, 2× or 3×, or type your own amount in “Other.” Every amount updates. Turn on “Show approximate weights” to see grams and ounces for common baking ingredients.'],
    ['What does “Doesn’t divide evenly” mean?', 'At that batch size an item like eggs or cans comes out as a fraction, for example 1.5 eggs. Round up or down, or beat the eggs and measure out part of one.'],
    ['How do I find a recipe?', 'Search on the Recipes screen by name, ingredient, category, event name or date, or tap a category to filter.'],
  ]],
  ['Events and menus', [
    ['What are events?', 'Events record what we made for a get-together: the recipes, how big a batch, and notes like “ran out by 3pm, make 4× next time.” Editors add them; everyone can read them.'],
    ['How do I find what we made for a party?', 'Search the Recipes screen for the event’s name (like “graduation”) or its date. Or open the Events tab and search, or pick a date range.'],
    ['What is the Menu?', 'Tap “Menu” at the top of the Recipes screen to see the whole cookbook laid out like a restaurant menu. Each event also has a “Menu card” listing the dishes for that day. Both update by themselves.'],
  ]],
  ['Sharing', [
    ['How do I share a recipe?', 'Open it and tap “Share / QR.” Send the link, or let someone scan the code. They can open that recipe without an account.'],
    ['Can I print a recipe card?', 'Yes. Open the recipe and tap “Print card.” It’s sized for 4×6 cards, with a QR code in the corner that opens the recipe.'],
    ['Can I have my own cookbook too?', 'Yes, with the same account. Go to More › Your cookbooks, type a name under “Start a new cookbook,” and tap Create. It’s private to you. Tap Open next to a cookbook to switch between them.'],
    ['Can I copy family recipes into my own cookbook?', 'Yes, if the family shares its cookbook with yours. Send them the family code from your own cookbook’s More tab. Their recipes will then appear under “Shared with us,” each with a “Copy to our cookbook” button.'],
    ['Who can see the recipes I add?', 'Everyone in the cookbook (once approved), anyone you send a recipe’s link or QR code to, and any family the cookbook is shared with.'],
  ]],
];

function helpView() {
  const c = store.cloud;
  const signedIn = !c.configured || !!c.session.household;
  view.innerHTML = `
    <header class="top"><a class="back" href="${signedIn ? '#/more' : '#/'}">‹ ${signedIn ? 'More' : 'Back'}</a></header>
    <h2 class="title">Help &amp; FAQ</h2>
    <p class="sub">Answers for people new to Fork. Tap a question to open it.</p>
    ${FAQ.map(([group, qs]) => `
      <div class="section faq"><h4>${h(group)}</h4>
        ${qs.map(([q, a]) => `<details><summary>${h(q)}</summary><p>${h(a)}</p></details>`).join('')}
      </div>`).join('')}
    <p class="hint" style="text-align:center">Still stuck? Ask the person who invited you.</p>`;
}

// ---------- Pull down to refresh (Home Screen app) ----------
// iPhone gives Home Screen web apps no pull-to-refresh of their own, so Fork draws one.
// Pull down from the top of any screen and let go to reload the newest recipes and app.
(function pullToRefresh() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!standalone) return;   // Safari already has its own
  const ind = document.createElement('div');
  ind.className = 'ptr';
  ind.setAttribute('aria-hidden', 'true');
  ind.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>';
  document.body.appendChild(ind);
  const TRIGGER = 70, MAX = 110;
  let startY = null, pull = 0;
  const reset = () => { ind.style.transform = ''; ind.style.opacity = '0'; ind.classList.remove('ready'); };
  addEventListener('touchstart', e => {
    const blocked = window.scrollY > 0 || dlg.open || document.body.classList.contains('display') || e.touches.length > 1
      || e.target.closest('input, textarea, select, dialog, .viewer');
    startY = blocked ? null : e.touches[0].clientY;
    pull = 0;
  }, { passive: true });
  addEventListener('touchmove', e => {
    if (startY === null) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 0 || window.scrollY > 0) { pull = 0; reset(); return; }
    pull = Math.min(MAX, dy * 0.5);
    ind.style.opacity = String(Math.min(1, pull / TRIGGER));
    ind.style.transform = `translate(-50%, ${pull}px) rotate(${pull * 3}deg)`;
    ind.classList.toggle('ready', pull >= TRIGGER);
  }, { passive: true });
  addEventListener('touchend', () => {
    if (startY === null) return;
    startY = null;
    if (pull >= TRIGGER) { ind.classList.add('spin'); setTimeout(() => location.reload(), 150); }
    else reset();
    pull = 0;
  });
  addEventListener('touchcancel', () => { startY = null; pull = 0; reset(); });
})();

// ---------- start ----------
store.init().then(render).catch(err => {
  console.error(err);
  view.innerHTML = `<div class="empty">Fork couldn’t connect: ${h(err.message)}<br><button class="btn" onclick="location.reload()">Try again</button></div>`;
});
