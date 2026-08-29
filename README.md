# NutriCanada — Ratings, Comments & Ingredient Lookup

A Chrome extension (Manifest V3) with two equally central features
layered onto recipe pages on
[Canada's Food Guide](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/recipes.html):
a community **ratings & comments** system, and an **ingredient lookup**
tool that turns every ingredient into a clickable search showing real
Canadian grocery products and direct shopping links.

---

## Overview

Canada's Food Guide publishes hundreds of recipes but has no way for
people to rate them, discuss substitutions, or quickly check what a
listed ingredient actually looks like on a shelf, its nutrition
grade, or where to buy it nearby. This extension adds both of those
things on top of the existing government site without modifying it —
everything is injected client-side via a content script:

1. **Community feedback** — a 5-star rating system and threaded
   comments on every recipe, backed by a shared database so feedback
   is visible to everyone who visits that recipe.
2. **Ingredient lookup** — click any ingredient to see matching
   real products (with Nutri-Score and NOVA group) filtered to what's
   actually sold in Canada, plus one-click search links on Voilà and
   Metro.

Both features run independently of each other and are injected side
by side on the same recipe page.

## Feature 1: Ratings & Comments
- 5-star average rating per recipe, shown with a partial/half-star
  display and total rating count
- Threaded comments with replies and a like button
- Ratings are fully anonymous (one per browser, enforced client-side);
  comments carry a lightweight display name — just a label typed once
  and cached locally, with no account or password
- All data is read from and written to a shared backend (Supabase), so
  feedback is visible to every visitor of that recipe, not just the
  person who left it

## Feature 2: Ingredient Lookup
- Click any ingredient in a recipe to see real products that match it,
  pulled from **Open Food Facts Canada** (`ca.openfoodfacts.org`),
  which is filtered to products actually distributed in Canada rather
  than Open Food Facts' full global catalogue
- Each result shows the product name, brand, Nutri-Score grade, and
  NOVA processing-level group where available
- Ingredient text from a recipe (e.g. "2 cups all-purpose flour", "1
  can (540 mL) chickpeas, drained and rinsed") is normalized —
  quantities, units, and filler words (fresh/chopped/large/etc.) are
  stripped down to the core ingredient before searching
- If the exact phrase returns nothing, the search automatically
  broadens (e.g. "old-fashioned rolled oats" → "rolled oats" →
  "oats") until it finds a genuine match, rather than just giving up
- Results are filtered so that a product must actually contain the
  ingredient as a real word in its name (not just mentioned somewhere)
  and can't bury it inside an unrelated product's much longer name —
  this is what keeps a "garlic" search from surfacing a garlic-and-herb
  cheese spread, for example
- Each ingredient also gets "Search on Voilà" and "Search on Metro"
  buttons, generating a direct search URL on each grocery site. The
  extension remembers which store you tend to use so it can streamline
  the buttons after the first couple of uses, without ever collecting
  or sending that preference anywhere — it's stored only in the
  browser's local extension storage

## Architecture

```mermaid
flowchart TB
    subgraph Browser["Recipe page — canada.ca"]
        direction TB
        C1["content.js<br/>Ratings & Comments UI"]
        C2["ingredients.js<br/>Ingredient Lookup UI"]
        C3["storage.js<br/>Supabase read/write layer"]
    end

    BG["background.js<br/>Manifest V3 service worker"]
    SB[("Supabase<br/>recipes table")]
    OFF[("Open Food Facts Canada<br/>ca.openfoodfacts.org")]
    SHOP["Voilà / Metro<br/>generated search URLs"]

    C1 -->|read / write ratings & comments| C3
    C3 -->|REST API| SB

    C2 -->|chrome.runtime.sendMessage| BG
    BG -->|fetch| OFF

    C2 -->|opens in new tab| SHOP
```

`background.js` exists specifically because a content script's
`fetch()` runs in the *page's* security context (canada.ca), so a
direct request to a different origin gets blocked by the browser's
CORS policy even with `host_permissions` granted. Routing that one
request through the background service worker — which fetches with
the extension's own privileged, CORS-exempt context — is what makes
the ingredient lookup work at all. Ratings/comments don't have this
problem since Supabase sends proper CORS headers, so `storage.js`
talks to it directly from the content script.

## Tech stack

- **Vanilla JavaScript** — no framework, no build step; the extension
  runs exactly the files that are in the repo
- **Chrome Extension Manifest V3**
- **Supabase** (Postgres + auto-generated REST API) — backend for
  ratings/comments
- **Open Food Facts** (Canada-filtered instance) — ingredient/product
  data
- **Jest** — unit test suite (110 tests across normalization, the
  ingredient-matching algorithm, the Supabase read-modify-write cycle,
  network retry/error handling, and UI rendering)

## Data sources

| Source | What it's used for |
|---|---|
| [Canada's Food Guide — Recipes](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/recipes.html) | The live host site the extension runs on |
| [Open Food Facts Canada](https://ca.openfoodfacts.org/) | Real-time product lookups for the ingredient search feature |
| [Supabase — `recipes` table](https://supabase.com/dashboard/project/aaxoxdenpvhaedeptrob/editor/17477?schema=public) | Live datastore the extension reads/writes: one row per recipe URL, holding its `Ratings_json` and `Comments_json` |
| [Supabase — ingredient dataset table](https://supabase.com/dashboard/project/aaxoxdenpvhaedeptrob/editor/17566?schema=public) | Reference ingredient dataset |
| [Hugging Face — `offCanada/CGF_Recipes`](https://huggingface.co/datasets/offCanada/CGF_Recipes) | Dataset of Canada's Food Guide recipes |

## Project structure

```
manifest.json              Extension configuration (Manifest V3)
background.js              Service worker — proxies Open Food Facts requests
content.js                 Ratings & comments UI logic
content.css                Styling for the ratings/comments section
ingredients.js             Ingredient normalization, search, and popup UI
ingredients.css            Styling for the ingredient popup
storage.js                 Supabase read/write layer (ratings, comments, replies, likes)
icons/                     Extension icons (16/32/48/128px)
SUPABASE_SETUP.md          How to configure your own Supabase project for this extension
package.json               npm scripts and dev dependencies
jest.config.js             Jest test configuration
tests/                     Full unit test suite (see tests/README.md)
```

## Installation (load unpacked)

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select this project's folder.
5. Visit any recipe on
   [Canada's Food Guide](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/recipes.html)
   — the ratings/comments section and ingredient lookup will appear
   automatically.

## Backend setup

The extension needs a Supabase project to store ratings and comments.
See **[SUPABASE_SETUP.md](./SUPABASE_SETUP.md)** for:
- The two credentials to fill in at the top of `storage.js`
- The exact Row Level Security policies required for the anon key to
  read/update the `recipes` table
- A note on the read-modify-write pattern used for writes, and what a
  more concurrency-safe version would look like

## Running the tests

```bash
npm install
npm test
```

This runs the full Jest suite (see `tests/README.md` for a breakdown
of what each test file covers): ingredient normalization and search
logic, the ingredient-matching/relevance algorithm, the ratings/
comments UI, and the Supabase read-modify-write cycle including
network retry and error handling.

## Known limitations

- Writes to Supabase follow a read-the-row → modify in JavaScript →
  write-the-row-back pattern. It's simple and works well at normal
  usage levels, but it isn't atomic — two people submitting on the
  exact same recipe at the exact same instant could have one write
  overwrite the other. `SUPABASE_SETUP.md` documents the Postgres-RPC
  approach that would close this gap if it becomes a real concern.
- Ingredient matching is a rule-based heuristic (word-boundary
  matching against product names, with a fallback ladder that
  broadens the search term when nothing matches), not a machine-learned
  relevance model — it's tuned to favor showing nothing over showing
  the wrong product, so an unusually specific or oddly-named ingredient
  can occasionally come back empty even when a matching product exists
  somewhere in the catalogue.
- There's no moderation or reporting mechanism for comments yet.

## Acknowledgments

- [Open Food Facts](https://world.openfoodfacts.org/) for the open
  product database this extension queries
- [Health Canada](https://www.canada.ca/en/health-canada/services/food-guide.html)
  for Canada's Food Guide, the site this extension runs on
- Thank you, Louis Bastarache, for guiding me and reviewing my project throughout the entire internship period.
