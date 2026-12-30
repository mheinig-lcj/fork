# Fork 🍴

A family recipe box for iPhone. Scan old recipe cards, scale batches, log the recipes you made for each event, and share any recipe with a QR code.

**Live app:** https://mheinig-lcj.github.io/fork/

## What works now (v0.9)

- **Recipes** — search by name, ingredient, category, event name or date; filter by category.
- **Scan** — take photos of the front/back of a card (compressed to ~300 KB each). The photo stays with the recipe so the original handwriting is never lost.
- **Batch size** — ½×, 1×, 1.5×, 2×, 3× or any custom amount. Decimal amounts, tidy unit changes (6 tsp → 2 Tbsp), and a warning when something like eggs doesn't divide evenly.
- **Weights** — optional approximate grams/ounces for common baking ingredients.
- **Events** — name + date, the recipes made, the batch size used, and notes per recipe. Search by name or date range.
- **Share & print** — QR code and link for every recipe; printable 4×6 card with the QR code.
- **Backup** — download/restore everything as a JSON file.

- **Card-reader usage** — each cookbook sees its Claude reads this month on the More tab; Fork's administrator (table `app_admins`) sees every cookbook and can set a monthly limit per cookbook.
- **Help & FAQ** — answers for new people, reachable from the sign-in screen and the More tab.
- **Menus** — a restaurant-style menu of the whole cookbook (grouped by category, optional public link the owner turns on) and a menu card for each event (public by link, dish names only). Both refresh every minute, print on letter paper, and have a full-screen display mode for a tablet.
- **Roles & approval** — owner, editors (change anything, approve) and contributors (see everything, add recipes that wait for approval, can't change others' recipes). Separate editor and contributor invite codes.
- **Family sync** (when `js/config.js` has Supabase values) — sign in with email + password, join a family cookbook with an invite code, share your cookbook with other families (recipes, optionally event notes), copy their recipes into yours, and public QR links for any recipe.

Without Supabase values Fork runs on a single device (IndexedDB) with sample recipes.

## Setting up family sync
1. Create a Supabase project and turn off **Confirm email** (Authentication → Sign In / Providers → Email).
2. Run `supabase/schema.sql` in the SQL Editor.
3. Put the Project URL and publishable key in `js/config.js`.
4. On a project set up before these updates, also run `supabase/002_contributors.sql`, `003_menus.sql` and `004_usage.sql` (`schema.sql` already includes them), and redeploy the `read-card` function.
5. `.github/workflows/keep-awake.yml` pings the database every 3 days so the free project doesn't pause.

## Coming next

- Card reading and link import run in the Supabase Edge Function `supabase/functions/read-card` (needs the `ANTHROPIC_API_KEY` secret; JWT verification off — the function checks the signed-in family member itself).

## Project layout

```
index.html            app shell
css/app.css           styles (incl. 4×6 print layout)
js/app.js             screens and routing
js/store.js           picks local or family-sync storage
js/local.js           on-device storage (IndexedDB)
js/cloud.js           Supabase sign-in, families, sharing, photos
js/config.js          Supabase URL + publishable key
supabase/schema.sql   tables, security rules, storage bucket
js/scale.js           ingredient parsing, scaling, weights
js/images.js          photo compression
js/samples.js         sample recipes shown on first launch
vendor/qrcode.js      QR generator (MIT, Kazuhiko Arase)
vendor/supabase.js    supabase-js v2 (MIT)
```

No build step — GitHub Pages serves the files as-is.
