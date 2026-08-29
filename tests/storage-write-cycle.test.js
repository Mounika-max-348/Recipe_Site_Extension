// Complex tests for storage.js's Supabase read-modify-write cycle: the
// GET -> mutate-in-JS -> PATCH pattern every RecipeStorage write method
// uses, plus the request-level cache (_rowCache) that sits in front of
// every read. This is the layer storage.js's own comments flag as "not
// atomic" - these tests lock down its actual, current behavior so a
// future change to it is a deliberate decision, not an accident.

const { _fetchRow, _patchRow, RecipeStorage, RECIPES_ENDPOINT } = require('../storage.js');

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body))
  });
}

function makeRow(overrides = {}) {
  // A fresh, unique URL per call - _rowCache is keyed by URL and is
  // module-level (persists for the whole test file), so reusing one
  // fixed URL across tests would leak a cached row from an earlier test
  // into a later one. Uniqueness is what keeps every test isolated
  // without needing to reach into _rowCache directly.
  urlCounter += 1;
  return {
    id: 42,
    Recipe_url: `https://www.canada.ca/.../recipe-${urlCounter}.html`,
    Ratings_json: [],
    Comments_json: [],
    ...overrides
  };
}
let urlCounter = 0;

beforeEach(async () => {
  fetch.mockReset();
  await chrome.storage.local.clear();
});

describe('_fetchRow caching', () => {
  test('a second call for the same URL reuses the cached result (only one network call)', async () => {
    const url = 'https://www.canada.ca/.../fetchrow-test-1.html';
    fetch.mockReturnValue(jsonResponse([makeRow()]));

    await _fetchRow(url);
    await _fetchRow(url);

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('{ fresh: true } bypasses the cache and hits the network again', async () => {
    const url = 'https://www.canada.ca/.../fetchrow-test-2.html';
    fetch.mockReturnValue(jsonResponse([makeRow()]));

    await _fetchRow(url);
    await _fetchRow(url, { fresh: true });

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test('a failed lookup is not cached, so the next call retries the network', async () => {
    const url = 'https://www.canada.ca/.../fetchrow-test-3.html';
    fetch
      .mockReturnValueOnce(Promise.resolve({ ok: false, status: 500 }))
      .mockReturnValueOnce(jsonResponse([makeRow()]));

    await expect(_fetchRow(url)).rejects.toThrow();
    // If the failure had been cached, this second call would also throw
    // instead of returning a row.
    const row = await _fetchRow(url);
    expect(row).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test('returns null (not throw) when the recipe genuinely has no matching row', async () => {
    const url = 'https://www.canada.ca/.../fetchrow-test-4.html';
    fetch.mockReturnValue(jsonResponse([])); // Supabase: empty array = no match
    const row = await _fetchRow(url);
    expect(row).toBeNull();
  });
});

describe('_patchRow error handling', () => {
  test('surfaces the response body as the error message on a failed PATCH', async () => {
    fetch.mockReturnValue(jsonResponse('permission denied for table recipes', { ok: false, status: 403 }));

    await expect(_patchRow(42, { Ratings_json: [] }))
      .rejects.toThrow('permission denied for table recipes');
  });

  test('falls back to a generic message if the failed response has no body', async () => {
    fetch.mockReturnValue(Promise.resolve({
      ok: false,
      status: 500,
      text: () => Promise.reject(new Error('body already consumed'))
    }));

    await expect(_patchRow(42, {})).rejects.toThrow('Could not save to Supabase.');
  });
});

describe('RecipeStorage.likeComment - full read-modify-write cycle', () => {
  test('increments only the targeted comment, leaving every other field untouched', async () => {
    const row = makeRow({
      Comments_json: [
        { id: 'c1', name: 'Mouni', comment: 'Great recipe!', likes: 2, replies: [] },
        { id: 'c2', name: 'Louis', comment: 'Agreed', likes: 5, replies: [] }
      ]
    });

    fetch
      .mockReturnValueOnce(jsonResponse([row]))       // GET (fresh)
      .mockReturnValueOnce(jsonResponse([{ ...row }])); // PATCH response

    await RecipeStorage.likeComment(row.Recipe_url, 'c1');

    const patchCall = fetch.mock.calls[1];
    expect(patchCall[1].method).toBe('PATCH');
    const patchedComments = JSON.parse(patchCall[1].body).Comments_json;

    expect(patchedComments.find(c => c.id === 'c1').likes).toBe(3);
    expect(patchedComments.find(c => c.id === 'c2').likes).toBe(5); // unchanged
  });

  test('throws, and never calls PATCH, if the comment id no longer exists', async () => {
    const row = makeRow({ Comments_json: [{ id: 'c1', name: 'Mouni', comment: 'Hi', likes: 0 }] });
    fetch.mockReturnValueOnce(jsonResponse([row]));

    await expect(RecipeStorage.likeComment(row.Recipe_url, 'does-not-exist'))
      .rejects.toThrow('Comment not found.');
    expect(fetch).toHaveBeenCalledTimes(1); // GET only, no PATCH attempted
  });

  test('always reads fresh (bypasses cache) rather than liking against a stale row', async () => {
    const row = makeRow({ Comments_json: [{ id: 'c1', name: 'Mouni', comment: 'Hi', likes: 0 }] });
    fetch.mockReturnValue(jsonResponse([row]));

    await _fetchRow(row.Recipe_url); // warm the cache with a plain (non-fresh) read
    fetch.mockClear();

    fetch
      .mockReturnValueOnce(jsonResponse([row]))
      .mockReturnValueOnce(jsonResponse([row]));

    await RecipeStorage.likeComment(row.Recipe_url, 'c1');

    // Would be 1 call (PATCH only) if the earlier cached GET had been
    // reused instead of a fresh one being requested.
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('RecipeStorage.submitRating - "one rating per browser" guard + write', () => {
  test('rejects a second rating for the same recipe without ever calling the network', async () => {
    const url = 'https://www.canada.ca/.../minestrone-soup.html';
    await chrome.storage.local.set({ myRatings: { [url]: 5 } });

    await expect(RecipeStorage.submitRating(url, 4))
      .rejects.toThrow("You've already rated this recipe.");
    expect(fetch).not.toHaveBeenCalled();
  });

  test('appends the new rating, clears the cache, and remembers it locally', async () => {
    const row = makeRow({ Ratings_json: [{ name: 'Anonymous', rating: 5, created_at: '2026-01-01T00:00:00Z' }] });
    fetch
      .mockReturnValueOnce(jsonResponse([row]))       // fresh GET
      .mockReturnValueOnce(jsonResponse([{ ...row }])); // PATCH

    await RecipeStorage.submitRating(row.Recipe_url, 4);

    const patchedRatings = JSON.parse(fetch.mock.calls[1][1].body).Ratings_json;
    expect(patchedRatings).toHaveLength(2);
    expect(patchedRatings[1]).toMatchObject({ name: 'Anonymous', rating: 4 });

    // Locally remembered, so a second attempt is blocked without a network call.
    expect(await RecipeStorage.getMyRating(row.Recipe_url)).toBe(4);

    // Cache was cleared after the write - the next read should hit the
    // network again rather than returning the pre-rating cached row.
    fetch.mockClear();
    fetch.mockReturnValueOnce(jsonResponse([{ ...row, Ratings_json: patchedRatings }]));
    await _fetchRow(row.Recipe_url);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('RecipeStorage.getRatingStats - average computation', () => {
  test('computes a correctly-rounded average across mixed ratings', async () => {
    const row = makeRow({
      Ratings_json: [{ rating: 5 }, { rating: 4 }, { rating: 4 }] // avg 4.333...
    });
    fetch.mockReturnValueOnce(jsonResponse([row]));

    const stats = await RecipeStorage.getRatingStats(row.Recipe_url);
    expect(stats).toEqual({ average: 4.3, count: 3 });
  });

  test('returns { average: 0, count: 0 } for a recipe with no ratings yet', async () => {
    const row = makeRow({ Ratings_json: [] });
    fetch.mockReturnValueOnce(jsonResponse([row]));

    expect(await RecipeStorage.getRatingStats(row.Recipe_url)).toEqual({ average: 0, count: 0 });
  });

  test('returns { average: 0, count: 0 } gracefully when the recipe row does not exist at all', async () => {
    fetch.mockReturnValueOnce(jsonResponse([]));
    expect(await RecipeStorage.getRatingStats('https://unknown-recipe.example')).toEqual({ average: 0, count: 0 });
  });
});

describe('RecipeStorage.replyToComment', () => {
  test('appends a reply to the correct comment without disturbing its other replies', async () => {
    const row = makeRow({
      Comments_json: [
        { id: 'c1', name: 'Mouni', comment: 'Hi', likes: 0, replies: [{ name: 'Louis', comment: 'First reply' }] }
      ]
    });
    fetch
      .mockReturnValueOnce(jsonResponse([row]))
      .mockReturnValueOnce(jsonResponse([row]));

    await RecipeStorage.replyToComment(row.Recipe_url, 'c1', 'Caroline', 'Second reply');

    const patched = JSON.parse(fetch.mock.calls[1][1].body).Comments_json[0];
    expect(patched.replies).toHaveLength(2);
    expect(patched.replies[0].comment).toBe('First reply'); // untouched
    expect(patched.replies[1]).toMatchObject({ name: 'Caroline', comment: 'Second reply' });
  });
});
