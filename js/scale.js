// Ingredient parsing, batch scaling, unit tidying and approximate weights.

const FRAC = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅕': 1 / 5, '⅙': 1 / 6 };
const FC = Object.keys(FRAC).join('');
const NUM = `(?:\\d+\\s*[${FC}]|\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?|\\.\\d+|[${FC}])`;
const LEAD = new RegExp(`^\\s*(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?\\s*`);

export function parseNumber(s) {
  s = s.trim();
  let m;
  if ((m = s.match(new RegExp(`^(\\d+)\\s*([${FC}])$`)))) return +m[1] + FRAC[m[2]];
  if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
  if ((m = s.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
  if (FRAC[s] !== undefined) return FRAC[s];
  return parseFloat(s);
}

// Canonical units. Single-letter "t" = teaspoon and "T" = tablespoon, as on old cards.
const UNITS = [
  ['tsp', ['tsp', 'tsps', 'teaspoon', 'teaspoons', 't', 'ts'], 'tsp', 'tsp', 'vol', 1],
  ['tbsp', ['tbsp', 'tbsps', 'tablespoon', 'tablespoons', 'tbs', 'tbl', 'tbls', 'T'], 'Tbsp', 'Tbsp', 'vol', 3],
  ['cup', ['cup', 'cups', 'c'], 'cup', 'cups', 'vol', 48],
  ['floz', ['fl oz', 'fl. oz'], 'fl oz', 'fl oz', 'vol', 6],
  ['pint', ['pint', 'pints', 'pt'], 'pint', 'pints', 'vol', 96],
  ['quart', ['quart', 'quarts', 'qt'], 'quart', 'quarts', 'vol', 192],
  ['oz', ['oz', 'ounce', 'ounces'], 'oz', 'oz', 'wt', 28.35],
  ['lb', ['lb', 'lbs', 'pound', 'pounds'], 'lb', 'lb', 'wt', 453.6],
  ['g', ['g', 'gram', 'grams'], 'g', 'g', 'wt', 1],
  ['stick', ['stick', 'sticks'], 'stick', 'sticks', 'stick', 0],
  ['can', ['can', 'cans'], 'can', 'cans', 'count', 0],
  ['pkg', ['pkg', 'pkgs', 'package', 'packages', 'pkt', 'packet', 'packets', 'envelope', 'envelopes'], 'pkg', 'pkgs', 'count', 0],
  ['box', ['box', 'boxes'], 'box', 'boxes', 'count', 0],
  ['jar', ['jar', 'jars'], 'jar', 'jars', 'count', 0],
  ['clove', ['clove', 'cloves'], 'clove', 'cloves', 'count', 0],
  ['pinch', ['pinch', 'pinches'], 'pinch', 'pinches', 'misc', 0],
  ['dash', ['dash', 'dashes'], 'dash', 'dashes', 'misc', 0],
  ['slice', ['slice', 'slices'], 'slice', 'slices', 'count', 0],
  ['doz', ['dozen', 'doz'], 'dozen', 'dozen', 'misc', 0],
];

function matchUnit(rest) {
  // Returns [unitDef, matchedText] or null.
  for (const u of UNITS) {
    for (const alias of u[1]) {
      const caseSensitive = alias.length === 1;
      const re = new RegExp(`^(${alias.replace(/[.]/g, '\\.')})\\.?(?=\\s|$|,|\\))`, caseSensitive ? '' : 'i');
      const m = rest.match(re);
      if (m) {
        if (alias === 'c' && !/^c\.?\s/i.test(rest)) continue;
        return [u, m[0]];
      }
    }
  }
  return null;
}

export function parseLine(line) {
  const raw = line.trim();
  if (!raw) return { kind: 'blank', raw };
  if (/:\s*$/.test(raw) && raw.length < 40 && !LEAD.test(raw)) return { kind: 'header', raw, text: raw.replace(/:\s*$/, '') };
  const m = raw.match(LEAD);
  if (!m) return { kind: 'text', raw };
  const qty = parseNumber(m[1]);
  const qty2 = m[2] ? parseNumber(m[2]) : null;
  let rest = raw.slice(m[0].length);
  let unit = null;
  // Allow a parenthetical size before the unit: "1 (8 oz) pkg cream cheese"
  let paren = '';
  const pm = rest.match(/^(\([^)]*\))\s*/);
  if (pm) { paren = pm[1]; rest = rest.slice(pm[0].length); }
  const um = matchUnit(rest);
  if (um) { unit = um[0]; rest = rest.slice(um[1].length).trim(); }
  if (rest.startsWith('of ')) rest = rest.slice(3);
  return { kind: 'ing', raw, qty, qty2, unit, paren, item: rest.trim() };
}

export function fmt(n) {
  if (!isFinite(n)) return '';
  const r = Math.round(n * 100) / 100;
  return String(r);
}

function pluralizeWord(w) {
  if (!/^[a-z]+$/i.test(w) || /s$/i.test(w)) return w;
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ies';
  if (/(ch|sh|x|o)$/i.test(w)) return w + 'es';
  return w + 's';
}

// Approximate grams per US cup. More specific names first.
const DENSITY = [
  [/peanut butter/i, 258], [/buttermilk/i, 242], [/cream cheese/i, 232], [/sour cream/i, 230],
  [/(heavy|whipping) cream|half[- ]and[- ]half/i, 238], [/butter|margarine/i, 227], [/shortening|crisco|lard/i, 191],
  [/bread flour/i, 130], [/whole wheat flour/i, 120], [/cake flour/i, 114], [/flour/i, 125],
  [/brown sugar/i, 213], [/powdered sugar|confectioner|icing sugar/i, 120], [/sugar/i, 200],
  [/cornstarch|corn starch/i, 128], [/cornmeal|corn meal/i, 138], [/cocoa/i, 85], [/oats|oatmeal/i, 90],
  [/chocolate chips|chips/i, 170], [/raisins/i, 149], [/coconut/i, 85], [/pecans|walnuts|nuts|almonds/i, 120],
  [/graham cracker crumbs|cracker crumbs|bread ?crumbs/i, 100], [/rice/i, 185], [/cheese/i, 113],
  [/baking soda/i, 288], [/baking powder/i, 192], [/salt/i, 292], [/vanilla/i, 208],
  [/honey/i, 340], [/molasses/i, 337], [/corn syrup/i, 328], [/maple syrup|syrup/i, 312],
  [/oil/i, 218], [/yogurt/i, 245], [/milk/i, 242], [/water|juice|broth|stock/i, 237],
];

function gramsFor(qty, unit, item) {
  if (!unit) return null;
  if (unit[0] === 'stick' && /butter|margarine/i.test(item)) return qty * 113;
  if (unit[4] !== 'vol') return null;
  const d = DENSITY.find(([re]) => re.test(item));
  if (!d) return null;
  return (qty * unit[5] / 48) * d[1];
}

function fmtWeight(g) {
  const oz = g / 28.35;
  const gs = g < 10 ? (Math.round(g * 10) / 10) : Math.round(g);
  const ozs = oz < 1 ? Math.round(oz * 100) / 100 : Math.round(oz * 10) / 10;
  return `≈ ${gs} g · ${ozs} oz`;
}

// Choose a tidy volume unit after scaling (only tsp / Tbsp / cup).
function tidyVolume(qty, unit) {
  if (!unit || !['tsp', 'tbsp', 'cup'].includes(unit[0])) return [qty, unit];
  const tsp = qty * unit[5];
  const pick = tsp >= 12 ? 'cup' : tsp >= 3 ? 'tbsp' : 'tsp';
  const u = UNITS.find(x => x[0] === pick);
  return [tsp / u[5], u];
}

// Scale one line. Returns { html-safe parts } for rendering.
export function scaleLine(line, factor, { weights = false } = {}) {
  const p = parseLine(line);
  if (p.kind !== 'ing') return { ...p, text: p.text || p.raw };
  let qty = p.qty * factor;
  let qty2 = p.qty2 != null ? p.qty2 * factor : null;
  let unit = p.unit;
  if (factor !== 1 && qty2 == null) [qty, unit] = tidyVolume(qty, unit);
  else if (factor !== 1 && unit && ['tsp', 'tbsp', 'cup'].includes(unit[0])) {
    // keep ranges in the original unit
  }
  const big = (qty2 ?? qty) > 1;
  const unitText = unit ? (big ? unit[3] : unit[2]) : '';
  let item = p.item;
  if (!unit && factor !== 1 && p.qty <= 1 && qty > 1) {
    item = item.replace(/^([a-z]+)/i, w => pluralizeWord(w));
  }
  const qtyText = qty2 != null ? `${fmt(qty)}–${fmt(qty2)}` : fmt(qty);
  const isCount = !unit || unit[4] === 'count';
  const uneven = factor !== 1 && isCount && Math.abs(qty - Math.round(qty)) > 0.01;
  let weight = null;
  if (weights) {
    const g = gramsFor(qty2 ?? qty, unit, p.item);
    if (g) weight = fmtWeight(g);
  }
  return { kind: 'ing', qtyText, unitText, paren: p.paren, item, uneven, weight };
}

// Scale the first number in a yield line: "Makes 12 biscuits" -> "Makes 18 biscuits".
export function scaleYield(text, factor) {
  if (!text || factor === 1) return text || '';
  return text.replace(/\d+(?:\.\d+)?/, n => fmt(+n * factor));
}
