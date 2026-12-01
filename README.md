# Fork 🍴

A family recipe box for iPhone. Scan old recipe cards, scale batches, log the recipes you made for each event, and share any recipe with a QR code.

**Live app:** https://mheinig-lcj.github.io/fork/

## What works now (v0.1)

- **Recipes** — search by name, ingredient, category, event name or date; filter by category.
- **Scan** — take photos of the front/back of a card (compressed to ~300 KB each). The photo stays with the recipe so the original handwriting is never lost.
- **Batch size** — ½×, 1×, 1.5×, 2×, 3× or any custom amount. Decimal amounts, tidy unit changes (6 tsp → 2 Tbsp), and a warning when something like eggs doesn't divide evenly.
- **Weights** — optional approximate grams/ounces for common baking ingredients.
- **Events** — name + date, the recipes made, the batch size used, and notes per recipe. Search by name or date range.
- **Share & print** — QR code and link for every recipe; printable 4×6 card with the QR code.
- **Backup** — download/restore everything as a JSON file.

Data is stored on the device (IndexedDB) in this version.

## Coming next

1. **Family sync & sign-in** (Supabase) — shared recipe box for the family; public recipe links for QR codes.
2. **Automatic card reading** — a small Cloudflare Worker sends card photos to Claude to read handwriting and typed cards.
3. **Import from a link** — reads the recipe data most sites publish; keeps the URL, site and author.
4. **Households** — other families get their own cookbook and can share it with each other (recipes by default, event notes optional).

## Project layout

```
index.html            app shell
css/app.css           styles (incl. 4×6 print layout)
js/app.js             screens and routing
js/store.js           data layer (swap point for Supabase)
js/scale.js           ingredient parsing, scaling, weights
js/images.js          photo compression
js/samples.js         sample recipes shown on first launch
vendor/qrcode.js      QR generator (MIT, Kazuhiko Arase)
```

No build step — GitHub Pages serves the files as-is.
