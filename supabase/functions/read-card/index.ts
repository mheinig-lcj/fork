// Fork card reader — a Supabase Edge Function named "read-card".
// Reads recipe card photos with Claude, or pulls a recipe from a web page link.
// Needs the secret ANTHROPIC_API_KEY (Edge Functions → Secrets).
// Only signed-in members of a family cookbook can use it.

import { createClient } from 'npm:@supabase/supabase-js@2';

const MODEL = 'claude-sonnet-5-5';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    // Who is asking? Must be signed in and in a family cookbook.
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ error: 'Please sign in to Fork first.' }, 401);
    const body = await req.json();
    // Which cookbook is this for? The one open in the app, if the person is in it; else their first.
    const { data: m } = await admin.from('members').select('household_id').eq('user_id', user.id).order('created_at');
    if (!m?.length) return json({ error: 'Join a family cookbook first.' }, 403);
    const hid = m.some((x: { household_id: string }) => x.household_id === body.householdId) ? body.householdId : m[0].household_id;
    const categories: string[] = Array.isArray(body.categories) ? body.categories.slice(0, 60) : [];
    if (Array.isArray(body.images) && body.images.length) {
      return json(await readCard(body.images.slice(0, 4), categories, { db: admin, hid, userId: user.id, kind: 'card' }));
    }
    if (typeof body.url === 'string' && body.url) return json(await importUrl(body.url, categories, { db: admin, hid, userId: user.id, kind: 'link' }));
    return json({ error: 'Nothing to read.' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || 'Something went wrong.' }, 500);
  }
});

// ---------- Claude ----------
const TOOL = {
  name: 'save_recipe',
  description: 'Save the recipe that was read.',
  input_schema: {
    type: 'object',
    properties: {
      is_recipe: { type: 'boolean', description: 'False if there is no recipe here.' },
      title: { type: 'string' },
      yield: { type: 'string', description: 'e.g. "Makes 24 cookies" or "Serves 8". Empty if not stated.' },
      categories: { type: 'array', items: { type: 'string' }, description: 'One to three categories, preferring the provided list.' },
      ingredients: { type: 'array', items: { type: 'string' }, description: 'One ingredient per item, amount first. A sub-heading like "Frosting:" is its own item ending in a colon.' },
      steps: { type: 'array', items: { type: 'string' }, description: 'Directions split into short steps, in order.' },
      notes: { type: 'string', description: 'Margin notes, tips, oven temps not in steps, or family notes. Empty if none.' },
      card_from: { type: 'string', description: 'Whose recipe it is if the card says (e.g. "From the kitchen of Ruth"). Empty if not shown.' },
      author: { type: 'string', description: 'Web pages only: the recipe author if shown.' },
      unclear: { type: 'array', items: { type: 'string' }, description: 'Words or amounts you could not read with confidence.' },
    },
    required: ['is_recipe', 'title', 'ingredients', 'steps'],
  },
};

// ---------- Usage: count each run per cookbook, and keep to its monthly limit ----------
type Use = { db: any; hid: string; userId: string; kind: 'card' | 'link' };

async function logUse(u: Use, usedClaude: boolean) {
  try { await u.db.from('reader_usage').insert({ household_id: u.hid, user_id: u.userId, kind: u.kind, used_claude: usedClaude }); } catch { /* counting never blocks a read */ }
}

async function checkLimit(u: Use) {
  const { data: h } = await u.db.from('households').select('name, reader_limit').eq('id', u.hid).maybeSingle();
  if (h?.reader_limit === null || h?.reader_limit === undefined) return;
  const { data: used } = await u.db.rpc('reader_month_count', { hid: u.hid });
  if ((used ?? 0) >= h.reader_limit) {
    throw new Error(`${h.name || 'This cookbook'} has used all ${h.reader_limit} card reads for this month. Type this recipe in for now, or ask the person who runs Fork to raise the limit.`);
  }
}

async function claude(baseSystem: string, content: unknown[], u: Use) {
  const system = `${baseSystem}\nAlways answer by calling the save_recipe tool exactly once.`;
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) throw new Error('Card reading isn’t set up: add the ANTHROPIC_API_KEY secret in Supabase.');
  await checkLimit(u);
  await logUse(u, true);
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 4000,
      system,
      tools: [TOOL],
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content }],
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `Claude request failed (${r.status})`);
  let out = j.content?.find((c: { type: string }) => c.type === 'tool_use')?.input;
  if (!out) {
    // Fall back to JSON written as text.
    const text = (j.content || []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('');
    const m = text.match(/\{[\s\S]*\}/);
    try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
  }
  if (!out) throw new Error('Could not read a recipe from that. Try a clearer photo, or type it in.');
  if (out.is_recipe === false) throw new Error('No recipe found there.');
  return out;
}

const CARD_SYSTEM = `You transcribe old family recipe cards, which may be handwritten, typed, faded or stained.
Copy what is written faithfully: keep the cook's wording, amounts and abbreviations (like "T." or "c."), but write fractions as 1/2, 1 1/2 and so on.
Put one ingredient per line with its amount first. If ingredients are only mentioned inside the directions, list them as ingredients too.
Split the directions into short steps in order. Put margin notes, asides and tips in notes.
Never invent or guess amounts. If something is unreadable, write [?] in its place and add it to "unclear".
Several photos are the front and back of the same card.`;

async function readCard(images: string[], categories: string[], u: Use) {
  const content: unknown[] = images.map((src) => {
    const m = src.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!m) throw new Error('Unsupported photo.');
    return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
  });
  content.push({ type: 'text', text: `Read this recipe card.${categories.length ? ` Categories to choose from: ${categories.join(', ')}.` : ''}` });
  const r = await claude(CARD_SYSTEM, content, u);
  return {
    title: r.title || '', yield: r.yield || '', categories: r.categories || [],
    ingredients: r.ingredients || [], steps: r.steps || [], notes: r.notes || '',
    unclear: r.unclear || [],
    source: { type: 'card', from: r.card_from || '' },
  };
}

// ---------- Web pages ----------
const decode = (s: string) => String(s ?? '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&#x27;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/\s+/g, ' ').trim();

function findRecipe(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const f = findRecipe(n); if (f) return f; } return null; }
  const o = node as Record<string, unknown>;
  const t = o['@type'];
  if (t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))) return o;
  return findRecipe(o['@graph']) || null;
}

function toSteps(ins: unknown): string[] {
  if (!ins) return [];
  if (typeof ins === 'string') return ins.split(/\n+|(?<=\.)\s{2,}/).map(decode).filter(Boolean);
  if (Array.isArray(ins)) {
    return ins.flatMap((x) => {
      if (typeof x === 'string') return [decode(x)];
      const o = x as Record<string, unknown>;
      if (o['@type'] === 'HowToSection') return [o.name ? `${decode(o.name as string)}:` : '', ...toSteps(o.itemListElement)];
      return [decode((o.text || o.name || '') as string)];
    }).filter(Boolean);
  }
  return toSteps([ins]);
}

const nameOf = (a: unknown): string => {
  if (!a) return '';
  if (typeof a === 'string') return decode(a);
  if (Array.isArray(a)) return a.map(nameOf).filter(Boolean).join(', ');
  return decode(((a as Record<string, unknown>).name || '') as string);
};

const meta = (html: string, key: string) =>
  decode(html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)`, 'i'))?.[1] || '');

async function importUrl(url: string, categories: string[], u: Use) {
  let pageUrl: URL;
  try { pageUrl = new URL(url); } catch { throw new Error('That doesn’t look like a web address.'); }
  if (!/^https?:$/.test(pageUrl.protocol)) throw new Error('Only web links can be imported.');
  const res = await fetch(pageUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Fork recipe importer)', Accept: 'text/html' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`That site didn’t load (${res.status}).`);
  const html = (await res.text()).slice(0, 2_000_000);
  const site = meta(html, 'og:site_name') || pageUrl.hostname.replace(/^www\./, '');
  const source = { type: 'url', url: pageUrl.toString(), site, author: '' };

  // 1) Most recipe sites publish structured recipe data.
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const r = findRecipe(data);
    if (!r) continue;
    const ings = ((r.recipeIngredient || r.ingredients || []) as string[]).map(decode).filter(Boolean);
    if (!ings.length) continue;
    await logUse(u, false);
    const y = r.recipeYield;
    const cat = r.recipeCategory;
    return {
      title: decode(r.name as string),
      yield: decode(Array.isArray(y) ? (y.find((v) => /\D/.test(String(v))) ?? y[0]) as string : (y as string) || ''),
      categories: (Array.isArray(cat) ? cat : cat ? [cat] : []).map((c) => decode(c as string)).slice(0, 3),
      ingredients: ings,
      steps: toSteps(r.recipeInstructions),
      notes: '',
      unclear: [],
      source: { ...source, author: nameOf(r.author) || meta(html, 'author') },
    };
  }

  // 2) Otherwise let Claude pull it out of the page text.
  const text = decode(html.replace(/<(script|style|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')).slice(0, 40_000);
  const r = await claude('You extract a recipe from the text of a web page. Copy amounts exactly; never invent anything.', [
    { type: 'text', text: `Page: ${pageUrl}\n${categories.length ? `Categories to choose from: ${categories.join(', ')}\n` : ''}\n${text}` },
  ], u);
  return {
    title: r.title || '', yield: r.yield || '', categories: r.categories || [],
    ingredients: r.ingredients || [], steps: r.steps || [], notes: r.notes || '', unclear: r.unclear || [],
    source: { ...source, author: r.author || meta(html, 'author') },
  };
}
