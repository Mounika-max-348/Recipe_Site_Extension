# P6 Recipe Site Extension — NutriCanada Community Feedback

A Chrome extension built for the **Open Food Facts Canada (P6)** internship project. It doesn't build a new website — it injects community features directly onto the official [Canada Food Guide](https://www.canada.ca/en/health-canada/services/food-guide.html) recipe pages, which otherwise have no way for visitors to rate a recipe, leave feedback, or find where to buy an ingredient.

Two independent features get added to every recipe page:

1. **Ratings & Comments** — a 5-star rating and a threaded comment section (likes + replies), shared across everyone who has the extension installed, backed by a live Supabase database.
2. **Clickable Ingredients** — click any ingredient in the recipe's list and a popup shows matching real products from **Open Food Facts Canada** (with Nutri-Score and NOVA group), plus one-click links to search for it on **Voilà** or **Metro**.

---

## Table of contents

- [Features](#features)
- [Architecture](#architecture)
- [Tech stack, and why](#tech-stack-and-why)
- [Project structure](#project-structure)
- [Setup](#setup)
- [Data model](#data-model)
- [Known limitations](#known-limitations)
- [Credits](#credits)

---

## Features

### ⭐ Ratings & Comments
- 5-star rating per recipe, one rating per browser (enforced locally — see [Known limitations](#known-limitations))
- Threaded comments with display names, relative timestamps, likes, and replies
- Everything reads from and writes to a shared Supabase table, so feedback is visible to every user of the extension, not just the person who left it

### 🛒 Clickable ingredients
- Every ingredient in a recipe's list becomes clickable
- A popup shows real matching products pulled live from the Open Food Facts Canada database, each with Nutri-Score and NOVA group badges
- Direct "Search on Voilà" / "Search on Metro" links so the ingredient can actually be bought
- **Remembered store preference** — after choosing Voilà or Metro once, later ingredient clicks show that store as the one-click default instead of asking again every time (see [why this exists](#mentor-feedback-addressed) below)
- **Accurate ingredient matching** — ingredient text is normalized (quantities, units, prep instructions, and serving/garnish phrases like "for topping" are stripped) before being matched against real products, and a product must genuinely *be* the ingredient — not just mention it in passing — to be shown (see [Known limitations](#known-limitations) for the trade-off this makes)

### Mentor feedback addressed
> "If a user clicks five ingredients in a recipe, I don't think that he/she would like to answer the same question five times in a row. Maybe that search on OFF, Metro, Voila should be a parameter somewhere." — Louis Bastarache

The store choice is now a remembered preference (`chrome.storage.local`), not a repeated two-button decision on every single ingredient popup.

---

## Architecture

```mermaid
flowchart TD
    A["Canada.ca recipe page<br/>(host page — not owned by this project)"]
    B["Content scripts<br/>content.js · storage.js · ingredients.js<br/>injected via manifest.json"]
    C["Supabase<br/>Postgres + auto-generated REST API<br/>ratings & comments, Row Level Security"]
    D["Background service worker<br/>background.js"]
    E["Open Food Facts Canada API<br/>product search, Nutri-Score, NOVA"]
    F["Voilà / Metro<br/>external search links, opened in a new tab"]

    A -- "page loads, matches URL pattern" --> B
    B -- "injects feedback UI + makes ingredients clickable" --> A
    B -- "read / write ratings & comments" --> C
    B -- "chrome.runtime.sendMessage\n(NC_OFF_SEARCH)" --> D
    D -- "fetch() — background context can\ncross origins content scripts can't" --> E
    B -- "generated search URL" --> F
```

**Why the background worker sits between the content script and Open Food Facts:** a content script executes *inside* the host page's origin (`canada.ca`), so a direct `fetch()` to `openfoodfacts.org` is blocked by canada.ca's own CORS policy — it isn't the extension's cross-origin permission that applies there. Only privileged extension contexts (the background service worker) can make that request, using the `host_permissions` granted in `manifest.json`. So `ingredients.js` sends a `chrome.runtime.sendMessage({ type: 'NC_OFF_SEARCH', url })`, and `background.js` does the actual fetch and relays the JSON back.

**Why ratings/comments don't need that relay:** Supabase's REST endpoint is CORS-permissive by default for the origins it's configured to allow, so `storage.js` calls it directly from the content script.

---

## Tech stack, and why

| Layer | Choice | Why |
|---|---|---|
| Extension platform | **Manifest V3** (content scripts + background service worker) | The only way to inject UI into a page you don't own; V3 is the current required format (V2 is deprecated). |
| UI code | **Vanilla JavaScript**, no framework | The injected UI is a handful of self-contained pieces (rating widget, comment list, ingredient popup) — not enough moving parts to justify React/Vue's bundle size or build step, and a second reactive framework running inside someone else's page risks DOM/CSS conflicts. |
| Build tooling | **None** — plain `.js`/`.css` files, load-unpacked | No compiler, no `node_modules`, no bundler. Faster to load, easier to review line-by-line, and matches the project's actual scale (2 entrypoints: one content script, one background worker) — a framework like WXT pays for itself with many entrypoints or multi-browser targets, neither of which applies here. |
| Backend | **Supabase** (hosted Postgres + auto-generated REST API via PostgREST) | Replaces an earlier FastAPI-on-Render backend. No server code to write or host — the extension calls the REST API directly. One table (`recipes`) holds every recipe's ratings and comments as JSONB. |
| Backend security | **Row Level Security (RLS)** | The Supabase anon key ships inside the extension's source, so it's public by design. RLS is what actually enforces the boundary: the public key can `SELECT` and `UPDATE` rows, but never `INSERT` or `DELETE`. |
| Ingredient data | **Open Food Facts Canada API** | Free, open, crowdsourced product database with Nutri-Score — and this project exists specifically inside the Open Food Facts Canada internship, so it's the natural source of truth. |
| Client-side storage | **`chrome.storage.local`** | Lightweight, extension-native, no user accounts needed — used for the display name, "already rated" state, and the remembered store preference. |

---

## Project structure

```
Nutricanada-Ratings_and_Comments/
├── manifest.json          Manifest V3 config — permissions, content script registration, load order
├── background.js          Service worker; proxies Open Food Facts requests around CORS
├── content.js             Ratings & comments: injects the feedback section, modals, comment threads
├── storage.js             All Supabase reads/writes (ratings, comments)
├── ingredients.js         Ingredient detection, normalization, OFF search, product popup, store preference
├── content.css            Styles for the ratings/comments section
├── ingredients.css        Styles for the ingredient popup and product grid
├── config.example.js      Template for config.js — copy and fill in your own Supabase project values
├── config.js              [gitignored] your actual Supabase URL + anon key — created from the template above
├── icons/                 Extension icons (16/32/48/128 px)
├── SUPABASE_SETUP.md      Step-by-step Supabase project + Row Level Security setup
├── LICENSE                MIT
└── README.md              This file
```

---

## Setup

### 1. Clone the repo
```bash
git clone https://github.com/offCanada/Recipe_Site_Extension_P6.git
cd Recipe_Site_Extension_P6
```

### 2. Set up Supabase
Follow **[SUPABASE_SETUP.md](./SUPABASE_SETUP.md)** to create a project, create the `recipes` table, seed it (see [Data model](#data-model)), and set up the Row Level Security policies. You'll come away with two values: a project URL and an anon/public API key.

### 3. Configure the extension
```bash
cp config.example.js config.js
```
Open `config.js` and fill in the two values from step 2:
```js
const SUPABASE_URL = "https://YOUR-PROJECT-REF.supabase.co";
const SUPABASE_ANON_KEY = "YOUR-ANON-PUBLIC-KEY";
```
`config.js` is gitignored on purpose — it's loaded locally by the extension but never committed, so this repo doesn't publish a specific Supabase project's URL for anyone to find and hit.

### 4. Load the extension in Chrome
1. Open `chrome://extensions`
2. Turn on **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the `Recipe_Site_Extension_P6` folder (the one containing `manifest.json`)

### 5. Try it
Visit any Canada Food Guide recipe page, e.g.:
`https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/recipes/minestrone-soup.html`

You should see the ratings/comments section appear near the bottom of the page, and every ingredient in the ingredient list should be clickable.

---

## Data model

One Supabase table, `public.recipes`:

| Column | Type | Notes |
|---|---|---|
| `id` | primary key | |
| `created_at` | timestamp | |
| `Recipe_id` | text | e.g. `CFG_001` |
| `Recipe_url` | text | matched against the current page's URL to find the right row |
| `Source` | text | `Canada Food Guide` |
| `Ratings_json` | jsonb | array of `{ name, rating, created_at }` |
| `Comments_json` | jsonb | array of `{ id, name, comment, created_at, likes, replies }` |

All 141 Canada Food Guide recipes are seeded into this table ahead of time (see the recipe master CSV work in the project history); `Ratings_json` and `Comments_json` start as empty arrays and are populated entirely through the extension.

---

## Known limitations

Documented deliberately rather than hidden, since these are the honest trade-offs of this project's scope:

- **"One rating per user" is really "one rating per browser."** It's enforced via `chrome.storage.local`, which is per-browser-profile, not per-person. A real guarantee would need user accounts.
- **Rating/comment writes aren't atomic.** They're a read-modify-write (fetch the row → append in JS → `PATCH` the row back). Two simultaneous submissions could clobber each other. The fix, if this becomes a real problem, is a Postgres RPC function that appends to the JSONB column server-side in a single statement.
- **Ingredient matching favors precision over recall.** A product must consist mostly of the ingredient itself (at most 2 extra words in its name) to be shown — this was a deliberate fix after "salt" was returning potato chips and flavoured cashews that merely *mentioned* salt. The trade-off: a real product with an unusually long, heavily-branded name can get filtered out too.
- **Open Food Facts' public API has a 10 requests/minute rate limit** on some endpoints; the extension retries with backoff but can still show a temporary empty result under heavy testing.
- **Chrome-only.** No Firefox/Safari build. If cross-browser support becomes a real requirement, that's the point where a framework like WXT would start paying for itself (see [Tech stack](#tech-stack-and-why)).

---

## Credits

Built by **Mounika Potladurthi** as part of the Open Food Facts Canada (P6) internship, with mentorship from **Louis Bastarache**.

## License

MIT — see [LICENSE](./LICENSE).
