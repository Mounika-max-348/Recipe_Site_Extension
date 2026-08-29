// Complex tests for ingredients.js's network layer: retry-on-failure
// behavior, the multi-candidate search fallback ladder, and how the two
// interact. These go through chrome.runtime.sendMessage (ncBackgroundFetch)
// rather than a bare fetch mock, since that's the actual path ingredient
// searches take (see ingredients.js's own comment on why - content
// scripts can't fetch cross-origin directly; the background worker does
// it for them).
//
// Real setTimeout delays are used deliberately instead of Jest fake
// timers, so this suite also works unmodified under Jest 26 (needed for
// older Node versions - see tests/README.md) where the newer async fake
// timer APIs don't exist. That does make the retry tests take ~1-2s each
// instead of 0ms; jest's default 5000ms per-test timeout comfortably
// covers it.

const {
  fetchIngredientProducts,
  fetchWithFallback,
  buildSearchCandidates
} = require('../ingredients.js');

/**
 * Configures chrome.runtime.sendMessage (the mock from
 * tests/helpers/chromeMock.js) to answer with a scripted sequence of
 * responses, one per call, in order - modeling exactly what
 * ncBackgroundFetch expects back from background.js.
 */
function scriptResponses(responses) {
  let call = 0;
  chrome.runtime.sendMessage.mockImplementation((_msg, callback) => {
    const response = responses[Math.min(call, responses.length - 1)];
    call += 1;
    // Real chrome.runtime.sendMessage calls back asynchronously - matching
    // that (rather than synchronously) is what makes this an honest test
    // of ncBackgroundFetch's Promise wrapping, not just its happy path.
    setTimeout(() => callback(response), 0);
  });
}

function offResponse(products, count) {
  return { ok: true, status: 200, data: { products, count: (count === undefined || count === null) ? products.length : count } };
}

beforeEach(() => {
  chrome.runtime.sendMessage.mockReset();
  jest.clearAllMocks();
});

describe('fetchIngredientProducts - retry behavior', () => {
  test('retries once on a network error, then succeeds', async () => {
    scriptResponses([
      { networkError: true, message: 'DNS lookup failed' },
      offResponse([{ product_name: 'Sea Salt' }])
    ]);

    const result = await fetchIngredientProducts('salt', 1);

    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].name).toBe('Sea Salt');
  });

  test('retries once on HTTP 429 (rate limited), then succeeds', async () => {
    scriptResponses([
      { ok: false, status: 429 },
      offResponse([{ product_name: 'Sea Salt' }])
    ]);

    const result = await fetchIngredientProducts('salt', 1);

    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);
    expect(result.items).toHaveLength(1);
  });

  test('retries once on HTTP 503 (OFF-side throttling), then succeeds', async () => {
    scriptResponses([
      { ok: false, status: 503 },
      offResponse([{ product_name: 'Sea Salt' }])
    ]);

    const result = await fetchIngredientProducts('salt', 1);

    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);
    expect(result.items).toHaveLength(1);
  });

  test('does NOT retry on a non-retryable status (e.g. 404) - fails fast', async () => {
    scriptResponses([{ ok: false, status: 404 }]);

    await expect(fetchIngredientProducts('salt', 1)).rejects.toThrow(/404/);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  test('throws if BOTH the original attempt and the retry fail', async () => {
    scriptResponses([
      { ok: false, status: 503 },
      { ok: false, status: 503 }
    ]);

    await expect(fetchIngredientProducts('salt', 1)).rejects.toThrow(/503/);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);
  }, 10000);

  test('surfaces a distinct error when the response is not valid JSON', async () => {
    scriptResponses([{ ok: true, status: 200, parseError: true }]);

    await expect(fetchIngredientProducts('salt', 1)).rejects.toThrow(/not valid JSON/);
    // A parse error is not one of the retryable conditions (429/503/
    // network error) - it should fail on the first attempt, not retry.
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe('fetchIngredientProducts - response shaping', () => {
  test('filters out irrelevant products before returning (ncIsRelevant applied)', async () => {
    scriptResponses([offResponse([
      { product_name: 'Sea Salt' },
      { product_name: 'Fancy Whole Cashews with Sea Salt' } // should be filtered
    ])]);

    const result = await fetchIngredientProducts('salt', 1);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].name).toBe('Sea Salt');
  });

  test('computes hasMore correctly from the total count vs. page size', async () => {
    // NC_FETCH_POOL_SIZE is 24 (see ingredients.js) - 60 total results, page 1
    // should report more pages available; page 3 (72 > 60) should not.
    scriptResponses([offResponse(
      Array.from({ length: 8 }, () => ({ product_name: 'Sea Salt' })), 60
    )]);
    const page1 = await fetchIngredientProducts('salt', 1);
    expect(page1.hasMore).toBe(true);

    scriptResponses([offResponse(
      Array.from({ length: 8 }, () => ({ product_name: 'Sea Salt' })), 60
    )]);
    const page3 = await fetchIngredientProducts('salt', 3);
    expect(page3.hasMore).toBe(false);
  });

  test('silently drops malformed product entries instead of throwing', async () => {
    scriptResponses([offResponse([
      { product_name: 'Sea Salt' },
      { product_name: null },   // malformed - no name
      null,                      // malformed - not even an object
      undefined
    ])]);

    const result = await fetchIngredientProducts('salt', 1);
    expect(result.items).toHaveLength(1);
  });
});

describe('fetchWithFallback - the candidate ladder', () => {
  test('falls through to a broader candidate when the first returns zero items', async () => {
    // "sea salt flakes" -> candidates: ["sea salt flakes", "salt flakes", "flakes"]
    const candidates = buildSearchCandidates('sea salt flakes');
    expect(candidates[0]).toBe('sea salt flakes');

    scriptResponses([
      offResponse([]),                            // "sea salt flakes" -> nothing
      offResponse([{ product_name: 'Salt Flakes' }]) // "salt flakes" -> a real hit
    ]);

    const result = await fetchWithFallback('sea salt flakes', 1);

    expect(result.matchedQuery).toBe('salt flakes');
    expect(result.items).toHaveLength(1);
  });

  test('a failed candidate does not abort the ladder if a later one succeeds', async () => {
    scriptResponses([
      { ok: false, status: 500 },                     // first candidate: hard error, not retried (500 isn't retryable)
      offResponse([{ product_name: 'Salt Flakes' }])  // next candidate: succeeds
    ]);

    const result = await fetchWithFallback('sea salt flakes', 1);

    expect(result.items).toHaveLength(1);
    expect(result.matchedQuery).toBe('salt flakes');
  });

  test('throws only if EVERY candidate fails outright (nothing ever succeeded)', async () => {
    // 2 candidates for "sea salt" ("sea salt", "salt"), each failing with
    // a non-retryable status (500), so one response is consumed per
    // candidate - 2 total failing calls before the ladder gives up.
    scriptResponses([
      { ok: false, status: 500 },
      { ok: false, status: 500 }
    ]);

    await expect(fetchWithFallback('sea salt', 1)).rejects.toThrow();
  });

  test('resolves with an empty result (not an error) if every candidate legitimately has zero matches', async () => {
    scriptResponses([offResponse([]), offResponse([])]);

    const result = await fetchWithFallback('sea salt', 1);

    expect(result.items).toEqual([]);
    expect(result.matchedQuery).toBe('salt'); // broadest/last candidate
  });
});
