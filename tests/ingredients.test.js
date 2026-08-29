const {
  normalizeIngredient,
  ncCapitalize,
  generateSearchQuery,
  generateVoilaUrl,
  generateMetroUrl,
  ingredientEmoji,
  ncIsValidGrade,
  ncIsValidNova,
  ncMapProduct,
  ncIsRelevant,
  buildSearchCandidates,
  ncGetStorePref,
  ncSetStorePref,
  ncRenderShoppingSection
} = require('../ingredients.js');

function queryWordsFor(rawText) {
  return normalizeIngredient(rawText).split(' ').filter(w => w.length > 2);
}

describe('normalizeIngredient', () => {
  test('strips quantity, unit, and metric conversion', () => {
    expect(normalizeIngredient('125 mL (1/2 cup) shredded lower fat old Cheddar cheese'))
      .toBe('old cheddar cheese');
  });

  test('strips serving/garnish clauses ("for topping")', () => {
    // Regression test: this is the exact case that produced "top up
    // almonds" instead of "almonds" and led to unrelated products
    // ("Non-Veg Topping Mix") being shown instead of actual almonds.
    expect(normalizeIngredient('60 mL (1/4 cup) sliced almonds, for topping'))
      .toBe('almonds');
  });

  test('strips "to serve" / "for garnish" style clauses generally', () => {
    expect(normalizeIngredient('60 mL (1/4 cup) chopped fresh parsley, for garnish'))
      .toBe('parsley');
    expect(normalizeIngredient('1 mL (1/4 tsp) ground pepper, to serve'))
      .toBe('pepper');
  });

  test('keeps only the primary ingredient when an alternative is offered', () => {
    expect(normalizeIngredient('30 mL (2 tbsp) soft non-hydrogenated margarine'))
      .toBe('margarine');
    expect(normalizeIngredient('125 mL (1/2 cup) natural peanut butter or non-nut alternative'))
      .toBe('peanut butter');
  });

  test('drops parenthetical optionality notes', () => {
    expect(normalizeIngredient('125 mL (1/2 cup) 0% plain Greek yogurt (optional)'))
      .toBe('0% greek yogurt');
  });

  test('handles simple countable items with no unit', () => {
    expect(normalizeIngredient('2 red skinned apples, cored and sliced'))
      .toBe('red skinned apples');
  });

  test('returns an empty string for empty input rather than throwing', () => {
    expect(normalizeIngredient('')).toBe('');
  });
});

describe('generateSearchQuery / URL builders', () => {
  test('produces a plain lowercase query for the normalized ingredient', () => {
    expect(generateSearchQuery('almonds')).toBe('almonds');
  });

  test('Voila and Metro URLs are correctly encoded and point at the right hosts', () => {
    const voila = generateVoilaUrl('greek yogurt');
    const metro = generateMetroUrl('greek yogurt');
    expect(voila).toContain('voila.ca');
    expect(metro).toContain('metro.ca');
    expect(voila).not.toContain(' '); // must be URL-encoded, not raw
    expect(metro).not.toContain(' ');
  });
});

describe('ncCapitalize', () => {
  test('capitalizes only the first letter', () => {
    expect(ncCapitalize('greek yogurt')).toBe('Greek yogurt');
  });
});

describe('ingredientEmoji', () => {
  test('returns a non-empty emoji for a known ingredient', () => {
    expect(ingredientEmoji('almonds').length).toBeGreaterThan(0);
  });

  test('falls back gracefully for an unknown ingredient', () => {
    expect(typeof ingredientEmoji('some totally made up ingredient xyz')).toBe('string');
  });
});

describe('ncIsValidGrade / ncIsValidNova', () => {
  test.each(['a', 'b', 'c', 'd', 'e'])('accepts Nutri-Score grade "%s"', (g) => {
    expect(ncIsValidGrade(g)).toBe(true);
  });
  test('rejects a bogus Nutri-Score grade', () => {
    expect(ncIsValidGrade('z')).toBe(false);
    expect(ncIsValidGrade(undefined)).toBe(false);
  });
  test.each([1, 2, 3, 4])('accepts NOVA group %i', (n) => {
    expect(ncIsValidNova(n)).toBe(true);
  });
  test('rejects an out-of-range NOVA group', () => {
    expect(ncIsValidNova(5)).toBe(false);
    expect(ncIsValidNova(0)).toBe(false);
  });
});

describe('buildSearchCandidates', () => {
  test('single-word ingredient has exactly one candidate', () => {
    expect(buildSearchCandidates('almonds')).toEqual(['almonds']);
  });

  test('multi-word ingredient broadens from most-specific to least-specific', () => {
    const candidates = buildSearchCandidates('greek yogurt plain');
    expect(candidates[0]).toBe('greek yogurt plain');
    expect(candidates[candidates.length - 1].split(' ').length).toBe(1);
  });
});

describe('ncIsRelevant - the ingredient-accuracy regression suite', () => {
  // These are the literal products from the two bug reports: searching
  // "salt" was returning chips/cashews/crisps that merely *mention* salt
  // rather than being salt.
  const badMatches = [
    { product_name: 'Kettle Brand Krinkle Cut Pink Salt Potato Chips' },
    { product_name: 'Fancy Whole Cashews with Sea Salt' },
    { product_name: 'Veggie Crisps sea salt' },
    { product_name: 'Non-Veg Topping Mix' } // the original "top up almonds" bug
  ];
  const goodMatches = [
    { product_name: 'Sea Salt' },
    { product_name: 'Table Salt' },
    { product_name: 'Kosher Salt' },
    { product_name: 'Fine Sea Salt' }
  ];

  test.each(badMatches)('rejects "$product_name" for a salt/almonds search', (p) => {
    const words = p.product_name.toLowerCase().includes('almond')
      ? queryWordsFor('60 mL sliced almonds, for topping')
      : queryWordsFor('2 mL (1/2 tsp) salt (optional)');
    expect(ncIsRelevant(p, words)).toBe(false);
  });

  test.each(goodMatches)('accepts "$product_name" for a salt search', (p) => {
    const words = queryWordsFor('2 mL (1/2 tsp) salt (optional)');
    expect(ncIsRelevant(p, words)).toBe(true);
  });

  test('does not use the categories field (only product_name) to avoid crowd-tag noise', () => {
    const p = { product_name: 'Macadamia Nuts', categories: 'Salted nuts, snacks' };
    const words = queryWordsFor('2 mL (1/2 tsp) salt (optional)');
    expect(ncIsRelevant(p, words)).toBe(false);
  });

  test('genuine multi-word ingredient matches correctly', () => {
    const words = queryWordsFor('125 mL (1/2 cup) 0% plain Greek yogurt (optional)');
    expect(ncIsRelevant({ product_name: '0% Plain Greek Yogurt' }, words)).toBe(true);
    expect(ncIsRelevant({ product_name: 'Strawberry Cheesecake' }, words)).toBe(false);
  });

  test('tolerates ordinary singular/plural mismatch', () => {
    expect(ncIsRelevant({ product_name: 'Raw Almonds Whole' }, ['almond'])).toBe(true);
  });

  test('rejects an empty or missing product_name', () => {
    expect(ncIsRelevant({ product_name: '' }, ['salt'])).toBe(false);
    expect(ncIsRelevant({}, ['salt'])).toBe(false);
  });
});

describe('ncMapProduct', () => {
  test('maps a raw Open Food Facts product into the shape the UI expects', () => {
    const raw = {
      code: '123456',
      product_name: 'Sea Salt',
      brands: 'SomeBrand',
      nutriscore_grade: 'b',
      nova_group: 1,
      image_front_small_url: 'https://example.com/img.jpg'
    };
    const mapped = ncMapProduct(raw);
    expect(mapped).toMatchObject({
      name: 'Sea Salt',
      brand: 'SomeBrand',
      grade: 'b',
      nova: 1
    });
  });

  test('drops an invalid Nutri-Score/NOVA rather than passing bad data through', () => {
    const raw = { product_name: 'Mystery Product', nutriscore_grade: 'z', nova_group: 9 };
    const mapped = ncMapProduct(raw);
    expect(mapped.grade).toBeFalsy();
    expect(mapped.nova).toBeFalsy();
  });
});

describe('store preference (chrome.storage.local) - Louis Bastarache mentor-feedback feature', () => {
  beforeEach(async () => {
    await chrome.storage.local.clear();
  });

  test('defaults to null (never chosen) before anything is set', async () => {
    expect(await ncGetStorePref()).toBeNull();
  });

  test('persists a preference across get calls', async () => {
    await ncSetStorePref('voila');
    expect(await ncGetStorePref()).toBe('voila');
  });

  test('preference can be changed', async () => {
    await ncSetStorePref('voila');
    await ncSetStorePref('metro');
    expect(await ncGetStorePref()).toBe('metro');
  });

  test('resetting to null returns to the "ask" state', async () => {
    await ncSetStorePref('voila');
    await ncSetStorePref(null);
    expect(await ncGetStorePref()).toBeNull();
  });
});

describe('ncRenderShoppingSection', () => {
  const voilaUrl = 'https://voila.ca/products/search?q=salt';
  const metroUrl = 'https://www.metro.ca/en/online-grocery/search?filter=salt';

  test('with no preference, shows both store buttons and the "remember" prompt', () => {
    const html = ncRenderShoppingSection(null, voilaUrl, metroUrl);
    expect(html).toContain('Search on Voil');
    expect(html).toContain('Search on Metro');
    expect(html).toContain('Prefer one store?');
  });

  test('with "ask" preference, shows both buttons but not the nag prompt again', () => {
    const html = ncRenderShoppingSection('ask', voilaUrl, metroUrl);
    expect(html).toContain('Search on Voil');
    expect(html).toContain('Search on Metro');
    expect(html).not.toContain('Prefer one store?');
  });

  test('with a chosen preference, shows exactly one primary button plus a change link', () => {
    const html = ncRenderShoppingSection('voila', voilaUrl, metroUrl);
    expect(html).toContain('Search on Voil');
    expect(html).toContain('Metro instead');
    expect(html).toContain('Change');
  });
});
