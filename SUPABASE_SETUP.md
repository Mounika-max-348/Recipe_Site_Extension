# Connecting the extension to Supabase

## 1. Create your config.js

**Required before you can load the extension at all** - `manifest.json`
lists `config.js` as a content script, so Chrome will refuse to load the
unpacked extension until this file exists.

```bash
cp config.example.js config.js
```

Then open `config.js` and fill in:

```js
const SUPABASE_URL = "https://YOUR-PROJECT-REF.supabase.co";
const SUPABASE_ANON_KEY = "YOUR-ANON-PUBLIC-KEY";
```

Find both in the Supabase dashboard: **Project Settings -> API**.
Use the **anon / public** key, never the `service_role` key (that one
must never ship in client-side code).

`config.js` is gitignored - it's your own local file, never committed.

## 2. Row Level Security (required)

The anon key only works once RLS policies explicitly allow it to read
and update `public.recipes`. Run this in the Supabase SQL editor
(adjust table/column names if yours differ):

```sql
alter table public.recipes enable row level security;

create policy "Anyone can read recipes"
  on public.recipes for select
  to anon
  using (true);

create policy "Anyone can update ratings/comments"
  on public.recipes for update
  to anon
  using (true)
  with check (true);
```

This intentionally does NOT grant `insert` or `delete` to `anon` -
the extension only ever reads a row and updates its
`Ratings_json` / `Comments_json` columns, matching "never create a
new recipe row, never delete anything."

## 3. Reload the extension

`chrome://extensions` -> the NutriCanada card -> reload icon. Open a
recipe page and check the DevTools console for errors if the
feedback section doesn't load.

## A note on write safety

Ratings and comments are added via a read-the-row -> append in
JavaScript -> write-the-row-back pattern (see `storage.js`). That's
simple and works well for a class project, but it's not atomic: if
two people submit within the same instant, the second write could
overwrite the first. If this app gets real concurrent traffic, the
fix is a Postgres function that appends to the JSONB column inside a
single `UPDATE ... SET Comments_json = Comments_json || jsonb_build_object(...)`
statement, called via Supabase RPC instead of a raw PATCH. Happy to
add that if it becomes a real concern.
