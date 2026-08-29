// Talks directly to Supabase (PostgREST) instead of the old FastAPI/Render
// backend. Ratings and comments for all 141 seeded recipes live in one
// table, and every browser (every user) reads/writes that same table -
// so a rating or comment posted by one person shows up for everyone.
//
// Table: public.recipes
//   id             (pk)
//   created_at
//   Recipe_id
//   Recipe_url     <- matched against the page URL
//   Source
//   Ratings_json   [{ name, rating, created_at }, ...]
//   Comments_json  [{ id, name, comment, created_at, likes, replies }, ...]
//
// SETUP (required before this works):
// 1. Fill in SUPABASE_URL and SUPABASE_ANON_KEY below.
//    Supabase dashboard -> Project Settings -> API -> "Project URL" and
//    "anon public" key. The anon key is meant to be shipped in client
//    code like this - it's not a secret - but it only works once you've
//    set Row Level Security policies on `recipes` that allow the `anon`
//    role to SELECT and UPDATE. Without those policies every request
//    below will fail with a permissions error.
// 2. Add your project's domain to host_permissions in manifest.json
//    (already set to the wildcard https://*.supabase.co/*, which covers
//    standard hosted Supabase projects).
//
// A note on "always append, never overwrite": every write here does a
// read-modify-write (fetch the row, append in JS, PATCH the row back).
// That's simple and matches what's asked, but it's not atomic - if two
// people submit at the exact same moment, one write can clobber the
// other. Fine for a class project / low-traffic demo. If that ever
// becomes a real problem, the fix is a Postgres function (RPC) that
// appends to the JSONB column server-side in a single statement -
// happy to add that if you want it later.

const SUPABASE_URL = "https://aaxoxdenpvhaedeptrob.supabase.co"; // <-- fill in
const SUPABASE_ANON_KEY = "sb_publishable_sMK5qpWUs5TGnoLmWusk8w_ouFubE3L";

const SUPABASE_HEADERS = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  "Content-Type": "application/json"
};

const RECIPES_ENDPOINT = `${SUPABASE_URL}/rest/v1/recipes`;

// Per-URL cache of the in-flight/most recent row fetch, so that a single
// refreshFeedbackSection() (which asks for stats + comments together)
// only hits the network once instead of twice.
const _rowCache = new Map();

function _clearCache(url) {
  _rowCache.delete(url);
}

async function _fetchRow(url, { fresh = false } = {}) {
  if (!fresh && _rowCache.has(url)) {
    return _rowCache.get(url);
  }

  const promise = (async () => {
    let res;
    try {
      res = await fetch(
        `${RECIPES_ENDPOINT}?select=*&Recipe_url=eq.${encodeURIComponent(url)}`,
        { headers: SUPABASE_HEADERS }
      );
    } catch (err) {
      throw new Error("Unable to load reviews. Please try again later.");
    }
    if (!res.ok) {
      throw new Error("Unable to load reviews. Please try again later.");
    }
    const rows = await res.json();
    return rows[0] || null;
  })();

  _rowCache.set(url, promise);
  promise.catch(() => _clearCache(url)); // don't cache a failed lookup
  return promise;
}

function _parseArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function _round1(n) {
  return Math.round(n * 10) / 10;
}

function _genId() {
  return (crypto.randomUUID && crypto.randomUUID()) ||
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Stored comment shape (what goes in Comments_json) -> shape content.js
// renders (username/text/likes/replies).
function _toDisplayComment(stored) {
  return {
    id: stored.id,
    username: stored.name,
    text: stored.comment,
    likes: stored.likes || 0,
    created_at: stored.created_at,
    replies: (stored.replies || []).map(r => ({
      username: r.name,
      text: r.comment
    }))
  };
}

async function _patchRow(id, fields) {
  const res = await fetch(`${RECIPES_ENDPOINT}?id=eq.${id}`, {
    method: "PATCH",
    headers: { ...SUPABASE_HEADERS, Prefer: "return=representation" },
    body: JSON.stringify(fields)
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(detail || "Could not save to Supabase.");
  }
  const rows = await res.json();
  return rows[0];
}

const RecipeStorage = {
  // --- Local display name (cached in chrome.storage.local) ---

  async getUsername() {
    const data = await chrome.storage.local.get(["username"]);
    return data.username || null;
  },

  async setUsername(name) {
    await chrome.storage.local.set({ username: name });
  },

  // --- Ratings ---

  // "One rating per user" is enforced locally: this browser remembers
  // which recipes it has already rated (chrome.storage.local) and the UI
  // hides the rate button once a rating exists, replacing it with a
  // read-only "You rated X" display. This is a per-browser guarantee,
  // not a per-person one - e.g. it won't stop someone from rating again
  // in a different browser profile or after clearing extension data -
  // but there's no reliable per-person identity to check against
  // server-side without adding real accounts.

  async getMyRating(url) {
    const data = await chrome.storage.local.get(['myRatings']);
    const myRatings = data.myRatings || {};
    return Object.prototype.hasOwnProperty.call(myRatings, url) ? myRatings[url] : null;
  },

  async _setMyRating(url, rating) {
    const data = await chrome.storage.local.get(['myRatings']);
    const myRatings = data.myRatings || {};
    myRatings[url] = rating;
    await chrome.storage.local.set({ myRatings });
  },

  async getRatingStats(url) {
    const row = await _fetchRow(url);
    if (!row) return { average: 0, count: 0 };

    const ratings = _parseArray(row.Ratings_json);
    const count = ratings.length;
    const average = count
      ? _round1(ratings.reduce((sum, r) => sum + Number(r.rating || 0), 0) / count)
      : 0;
    return { average, count };
  },

  async submitRating(url, rating) {
    const already = await RecipeStorage.getMyRating(url);
    if (already !== null) {
      throw new Error("You've already rated this recipe.");
    }

    const row = await _fetchRow(url, { fresh: true });
    if (!row) {
      throw new Error("This recipe isn't in our database yet.");
    }

    // Ratings stay anonymous by default (no name prompt), matching the
    // original design - but the "name" field is still populated so the
    // stored JSON matches the agreed schema.
    const username = await RecipeStorage.getUsername();
    const ratings = _parseArray(row.Ratings_json);
    ratings.push({
      name: username || "Anonymous",
      rating,
      created_at: new Date().toISOString()
    });

    await _patchRow(row.id, { Ratings_json: ratings });
    _clearCache(url);
    await RecipeStorage._setMyRating(url, rating);
  },

  // --- Comments ---

  async getComments(url) {
    const row = await _fetchRow(url);
    if (!row) return [];

    const comments = _parseArray(row.Comments_json)
      .slice()
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return comments.map(_toDisplayComment);
  },

  async addComment(url, username, text) {
    const row = await _fetchRow(url, { fresh: true });
    if (!row) {
      throw new Error("This recipe isn't in our database yet.");
    }

    const comments = _parseArray(row.Comments_json);
    comments.push({
      id: _genId(),
      name: username,
      comment: text,
      created_at: new Date().toISOString(),
      likes: 0,
      replies: []
    });

    await _patchRow(row.id, { Comments_json: comments });
    _clearCache(url);
  },

  async likeComment(url, commentId) {
    const row = await _fetchRow(url, { fresh: true });
    if (!row) {
      throw new Error("This recipe isn't in our database yet.");
    }

    const comments = _parseArray(row.Comments_json);
    const target = comments.find(c => c.id === commentId);
    if (!target) throw new Error("Comment not found.");
    target.likes = (target.likes || 0) + 1;

    await _patchRow(row.id, { Comments_json: comments });
    _clearCache(url);
  },

  async replyToComment(url, commentId, username, text) {
    const row = await _fetchRow(url, { fresh: true });
    if (!row) {
      throw new Error("This recipe isn't in our database yet.");
    }

    const comments = _parseArray(row.Comments_json);
    const target = comments.find(c => c.id === commentId);
    if (!target) throw new Error("Comment not found.");
    if (!target.replies) target.replies = [];
    target.replies.push({
      name: username,
      comment: text,
      created_at: new Date().toISOString()
    });

    await _patchRow(row.id, { Comments_json: comments });
    _clearCache(url);
  }
};

// ============================================================
// Test hook - CommonJS export for the Jest suite (tests/).
// No-op in the real browser content-script context (module is undefined
// there); only active under Node/Jest.
// ============================================================
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    _parseArray, _round1, _genId, _toDisplayComment, _clearCache,
    // Read-modify-write layer - added for tests/storage-write-cycle.test.js
    _fetchRow, _patchRow, RecipeStorage, RECIPES_ENDPOINT
  };
}
