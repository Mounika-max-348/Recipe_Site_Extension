# Tests

A Jest suite covering the project's pure/testable logic: ingredient
normalization, product-relevance matching, URL generation, the store
preference feature, and the Supabase data-shaping helpers.

## Running

```bash
npm install
npm test              # run once
npm run test:watch    # re-run on file changes
npm run test:coverage # run with a coverage report
```

## How this works with plain (non-module) extension scripts

`content.js`, `storage.js`, and `ingredients.js` are loaded as three
`<script>` tags sharing one global scope in the real browser — see
`manifest.json`'s `content_scripts` order. They were never written as
ES/CommonJS modules, and rewriting them as such would mean changing how
the extension actually loads, which is more invasive than tests should
require.

Instead, each file has one small, additive block at the very bottom:

```js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalizeIngredient, /* ...other pure functions */ };
}
```

`module` doesn't exist in a browser content-script context, so this is a
complete no-op there — the shipped extension behaves exactly as before.
Under Node/Jest, it's what lets `require('../ingredients.js')` return the
real functions to test directly, instead of needing a bundler.

The one wrinkle: `content.js` and `ingredients.js` each self-invoke their
own init function at the bottom of the file (`if (document.readyState
=== 'loading') { ... } else { initFn(); }`), matching how a browser
actually starts them. Requiring the file in Node runs that too — which is
fine, because `isRecipePage()` correctly returns `false` on jsdom's
default non-canada.ca test URL, so it's a safe no-op (and is itself
covered directly by `content.test.js`'s `isRecipePage` tests, using a
real recipe-shaped `document`). `tests/helpers/chromeMock.js` stubs a
bare `isRecipePage` as a global purely so `ingredients.js`'s init block
has something to call when it's required on its own, without content.js
sharing the same global scope the way it does for real.

## What's covered vs. what isn't (and why)

**Covered — pure logic, the highest-value target for unit tests:**
- `normalizeIngredient` — quantity/unit/instruction stripping
- `ncIsRelevant` — the product-matching accuracy fixes, with the actual
  products from the two real bug reports (chips/cashews/crisps matching
  "salt", "Non-Veg Topping Mix" matching "almonds") locked in as
  permanent regression tests
- `buildSearchCandidates`, URL builders, `ncMapProduct`, Nutri-Score/NOVA
  validation, emoji lookup
- The store-preference feature (`ncGetStorePref`/`ncSetStorePref`/
  `ncRenderShoppingSection`) — the mentor-feedback fix
- Supabase data-shaping (`_parseArray`, `_toDisplayComment`, `_round1`,
  `_genId`)
- `isRecipePage`'s URL/DOM detection logic (English + French patterns)
- HTML-rendering helpers (`escapeHtml`, `avatarHTML`, `generateStarsDisplay`,
  `generateCommentsHTML`, `renderFeedbackHTML`) — string output, checked
  with jsdom but no real browser needed

**Not covered here, and why that's a different kind of test:**
- **Live network calls** (`fetchIngredientProducts`, `_fetchRow`,
  `_patchRow`, the actual Supabase/Open Food Facts requests) — these
  need `fetch` mocked per-scenario (success, 4xx, network error, rate
  limit) rather than one shared mock. Worth adding as its own
  `network.test.js` if the fetch/retry logic changes again; today's
  `global.fetch` mock is only there so requiring the files doesn't crash.
- **DOM injection into a real recipe page** (`injectFeedbackSection`,
  `showIngredientPopup`, click handlers, modal open/close) — these
  manipulate `document.body` against a page structure this project
  doesn't own. That's an integration/E2E concern, not a unit-test one.
  If you want that layer, the standard next step is **Puppeteer**:
  launch real Chrome, load the unpacked extension, navigate to an actual
  (or saved/mocked) recipe page, and assert on what actually renders and
  responds to clicks. That's a meaningfully bigger setup than this Jest
  suite and is worth its own follow-up rather than bolting onto this one.
