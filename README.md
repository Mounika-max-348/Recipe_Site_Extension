# NutriCanada Community Feedback

A Chrome browser extension that adds community ratings/comments and
clickable, real-product ingredient lookups directly onto [Canada's Food
Guide](https://www.canada.ca/en/health-canada/services/food-guide.html)
recipe pages — features the official site doesn't have on its own.

Built as part of an Open Food Facts Canada internship project.

## Features

**Ratings & comments**
Adds a star rating and a comment section (with likes and replies) to
every recipe page. Ratings/comments are shared across everyone using
the extension via a Supabase table, so a rating left by one person
shows up for everyone else.

**Clickable ingredients**
Click any ingredient in a recipe's list and a popup shows:
- A normalized product name matched against [Open Food Facts
  Canada](https://ca.openfoodfacts.org/), with brand, Nutri-Score, and
  NOVA group
- One-click search links to **Voilà** and **Metro** so you can actually
  go buy it
- A remembered store preference, so after the first click you're not
  asked "Voilà or Metro?" for every single ingredient

## Tech stack, and why

| Piece | Choice | Why |
|---|---|---|
| Extension platform | Manifest V3, content scripts + a background service worker | The only way to draw UI on top of a page (canada.ca) this project doesn't own; MV3 is the current required format |
| UI code | Vanilla JavaScript, no framework, no build step | The injected UI is a handful of small, mostly-static components — a framework would add bundle weight and risk conflicting with canada.ca's own JS for no real benefit at this size |
| Backend | [Supabase](https://supabase.com/) (hosted Postgres + auto-generated REST API via PostgREST) | No server to write or host — the extension talks straight to the API. Replaced an earlier FastAPI/Render backend |
| Access control | Postgres Row Level Security | The anon key ships in client code by design; RLS is what limits it to `SELECT`/`UPDATE` only — no `INSERT`/`DELETE` |
| Product data | [Open Food Facts](https://world.openfoodfacts.org/) (Canada subdomain) | Free, open, crowdsourced product database with Nutri-Score — the natural fit for an Open Food Facts Canada project |
| Local state | `chrome.storage.local` | Lightweight, extension-native persistence for the display name, "already rated" state, and the shopping-site preference — no accounts needed |

## Architecture

```
Canada.ca recipe page
        │  content scripts inject UI
        ▼
config.js → storage.js → content.js → ingredients.js
        │                                   │
        ▼                                   ▼
   Supabase                     background.js (service worker)
(ratings/comments,                          │
 read-modify-write                          ▼
 via PostgREST)                  Open Food Facts (Canada)
                                  — routed through the background
                                    worker because content scripts
                                    run in canada.ca's own CORS
                                    context and can't fetch a
                                    cross-origin API directly
```

`config.js` and `storage.js` are loaded first so their top-level
constants/functions are available to `content.js` and `ingredients.js` —
all four run in the same content-script "isolated world," so nothing
needs to be imported/exported between them (see `manifest.json`).

## Project structure

```
.
├── manifest.json          # Extension manifest (MV3)
├── config.example.js      # Template for your own Supabase credentials
├── config.js              # Your real credentials (gitignored, you create this)
├── storage.js             # Supabase read/write helpers (RecipeStorage)
├── content.js             # Ratings & comments UI
├── content.css
├── ingredients.js         # Clickable ingredients + Open Food Facts lookup
├── ingredients.css
├── background.js          # Service worker - proxies OFF fetches around CORS
├── icons/
├── SUPABASE_SETUP.md       # Step-by-step Supabase + RLS setup
└── LICENSE
```

## Setup

1. **Clone the repo.**
2. **Create your config file** (required — the extension won't load without it):
   ```bash
   cp config.example.js config.js
   ```
   Fill in your Supabase project URL and anon key. Full walkthrough,
   including the required Row Level Security policies, in
   [`SUPABASE_SETUP.md`](./SUPABASE_SETUP.md).
3. **Load it in Chrome:**
   - Go to `chrome://extensions`
   - Enable **Developer mode** (top right)
   - Click **Load unpacked**, select this folder
4. Open any recipe on `canada.ca/.../kitchen/recipes/*.html` and the
   feedback section + clickable ingredients should appear.

No `npm install`, no build step — every file loads as-is.

## Known limitations

These are documented in the code as deliberate, honest trade-offs for a
class/internship-scale project, not oversights:

- **Ratings enforcement is per-browser, not per-person** — `chrome.storage.local`
  remembers what this browser has rated, which stops accidental double-submits
  but isn't real anti-abuse (see `storage.js`).
- **Comment writes aren't atomic** — they use a read → append → write-back
  pattern, so two simultaneous submissions could theoretically clobber each
  other. The fix (a Postgres RPC function appending to the JSONB column
  server-side) is scoped out in `storage.js` if this ever becomes a real
  concern.
- **Open Food Facts search is rate-limited** (10 requests/min/IP on their
  search endpoint) — results are cached per ingredient per tab session, and
  lookups only ever happen on click, never on page load.

## Credits

Built by **Mounika Potladurthi**, with guidance from Open Food Facts
Canada mentors Caroline Dubuc, Éloise Prévot, and Louis Bastarache.

## License

[MIT](./LICENSE)
