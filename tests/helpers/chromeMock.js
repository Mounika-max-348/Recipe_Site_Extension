// Minimal in-memory stand-in for the chrome.* extension APIs this project
// actually uses (chrome.storage.local, chrome.runtime.sendMessage/onMessage).
// Loaded automatically before every test file via jest.config.js's
// `setupFiles`, so `chrome` is always defined - the same way it's always
// defined for real inside an actual browser extension context.

function makeChromeMock() {
  const store = {};

  return {
    storage: {
      local: {
        get: jest.fn((keys) => {
          return new Promise((resolve) => {
            if (keys == null) return resolve({ ...store });
            const keyList = Array.isArray(keys) ? keys : [keys];
            const result = {};
            keyList.forEach(k => { if (k in store) result[k] = store[k]; });
            resolve(result);
          });
        }),
        set: jest.fn((items) => {
          return new Promise((resolve) => {
            Object.assign(store, items);
            resolve();
          });
        }),
        clear: jest.fn(() => {
          return new Promise((resolve) => {
            Object.keys(store).forEach(k => delete store[k]);
            resolve();
          });
        }),
        // Test-only helper, not a real chrome API - lets a test pre-seed
        // storage state without going through the async get/set above.
        __store: store
      }
    },
    runtime: {
      sendMessage: jest.fn(),
      onMessage: { addListener: jest.fn() }
    }
  };
}

global.chrome = makeChromeMock();

// storage.js, content.js, and ingredients.js are loaded as three separate
// <script> tags sharing ONE global scope in the real browser (see
// manifest.json's content_scripts order) - e.g. ingredients.js calls the
// bare `isRecipePage()` that content.js defines, with no import needed.
// Under Jest, each file is `require()`d into its own module scope
// instead, so that cross-file reference doesn't exist unless we shim it.
// This only matters for the self-invoking init block each file runs at
// load time (`if (document.readyState...) { ... }`); the tests exercise
// the real functions directly via each file's own exports, not this
// stub, so a "false" stub is all that's needed to let requiring the file
// succeed without side effects on jsdom's default (non-recipe) URL.
global.isRecipePage = global.isRecipePage || function () { return false; };

// Older jsdom (bundled with Jest 26, used for Node 10 compatibility)
// doesn't define global.crypto at all. storage.js's _genId() already has
// a fallback for browsers without crypto.randomUUID - this just makes
// sure `crypto` itself exists to be checked, matching every real browser
// this extension actually runs in.
if (typeof global.crypto === 'undefined') {
  global.crypto = {};
}

// storage.js/ingredients.js call fetch() directly (Supabase, Open Food
// Facts). Individual tests override this per-case; this default just
// stops "fetch is not defined" from breaking unrelated tests.
global.fetch = jest.fn(() =>
  Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })
);
