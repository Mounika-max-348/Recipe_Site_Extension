// Ingredient information feature - detects the ingredient list on a
// Canada Food Guide recipe page, makes each ingredient clickable, and
// shows a small popup with normalized name, real product matches
// (brand + Nutri-Score) from Open Food Facts, and Voila/Metro search
// links.
//
// This file is entirely separate from the Ratings & Comments feature
// (content.js/storage.js) and does not touch it. It reuses a few small
// utilities that content.js already defines - isRecipePage(),
// escapeHtml(), and closeModal() - since both files are loaded into the
// same content-script isolated world (see manifest.json: content.js is
// listed before ingredients.js in the same content_scripts entry).

// ============================================================
// 1. normalizeIngredient() - strip quantity/units/descriptors,
//    keep the core ingredient noun for search & display.
// ============================================================

const NC_UNIT_WORDS = [
  'mL', 'ml', 'l', 'L', 'litre', 'litres', 'liter', 'liters',
  'cup', 'cups', 'tbsp', 'tbs', 'tablespoon', 'tablespoons',
  'tsp', 'teaspoon', 'teaspoons', 'oz', 'ounce', 'ounces',
  'lb', 'lbs', 'pound', 'pounds', 'g', 'gram', 'grams',
  'kg', 'kilogram', 'kilograms', 'clove', 'cloves', 'can', 'cans',
  'package', 'packages', 'pkg', 'slice', 'slices', 'piece', 'pieces',
  'pinch', 'pinches', 'dash', 'bunch', 'bunches', 'head', 'heads',
  'stalk', 'stalks', 'sprig', 'sprigs', 'jar', 'jars'
];

const NC_FILLER_WORDS = [
  'large', 'medium', 'small', 'extra', 'jumbo',
  'fresh', 'frozen', 'dried', 'canned', 'raw', 'cooked',
  'chopped', 'sliced', 'minced', 'diced', 'grated', 'shredded',
  'crushed', 'peeled', 'cored', 'trimmed', 'halved', 'quartered',
  'ground', 'thinly', 'finely', 'coarsely', 'roughly',
  'virgin', 'extra-virgin', 'unsweetened', 'sweetened',
  'low', 'lower', 'fat', 'plain', 'creamy', 'whole',
  'ripe', 'boneless', 'skinless', 'organic',
  'unsalted', 'salted', 'softened', 'melted',
  'room', 'temperature', 'optional', 'packed', 'firmly',
  'lower-fat', 'reduced', 'light',
  // Serving/garnish instruction words. These describe what to DO with an
  // ingredient, not what it IS, so they don't belong in the search query -
  // e.g. "sliced almonds, for topping" should search "almonds", not
  // "topping almonds" (which was matching unrelated products whose name
  // just happened to contain "topping").
  'top', 'topping', 'toppings', 'garnish', 'garnished', 'garnishing',
  'serve', 'served', 'serving', 'servings', 'divided', 'reserved',
  'drizzle', 'drizzled', 'drizzling', 'sprinkle', 'sprinkled', 'sprinkling',
  'decorate', 'decorated', 'decorating', 'decoration', 'with', 'plus',
  // Bare prepositions left dangling once the word they were attached to
  // (topping/serving/garnish/...) is stripped above - e.g. "for" alone
  // surviving from "almonds, for topping". Numeric ranges ("2 to 3") are
  // already consumed by the quantity regex earlier, so it's safe to
  // treat a standalone "to"/"for" as pure filler at this point.
  'for', 'to',
  // Texture/quality descriptors that don't change what the product
  // fundamentally is (added after "soft non-hydrogenated margarine"
  // returned zero Open Food Facts results - too specific a phrase)
  'soft', 'hard', 'semi', 'firm', 'liquid', 'solid',
  'natural', 'pure', 'active', 'instant', 'quick',
  'homemade', 'prepared', 'ready', 'made', 'style',
  'hydrogenated', 'non-hydrogenated', 'fine', 'coarse',
  'granulated', 'powdered', 'liquefied', 'clarified'
];

// Generic hyphen-compound qualifiers - catches variants not worth
// listing individually one by one (non-dairy, low-sodium, sugar-free,
// fat-free, gluten-free, ...) without needing an exhaustive word list.
const NC_HYPHEN_COMPOUND_PATTERNS = [
  /\bnon-[a-z]+\b/gi,
  /\b(low|reduced|high|fat|sugar|salt|sodium)-[a-z]+\b/gi,
  /\b[a-z]+-free\b/gi
];

function normalizeIngredient(rawText) {
  if (!rawText) return '';
  let s = rawText;

  // Keep only the primary ingredient when alternatives are given
  // ("creamy peanut butter or non-nut alternative" -> "creamy peanut butter")
  s = s.split(/\s+or\s+/i)[0];

  // Drop trailing serving/garnish clauses as a whole phrase, before the
  // single-word filler pass below even runs - e.g. "sliced almonds, for
  // topping" -> "sliced almonds". Catching the full phrase here (rather
  // than relying only on the filler-word list) also handles wording that
  // list wouldn't anticipate ("for dusting", "for drizzling over").
  s = s.replace(/,?\s*(?:for|to)\s+(top|topping|garnish|serving|serve|dust|dusting|drizzl\w*|sprinkl\w*|decorat\w*)\b.*$/i, '');

  // Drop parenthetical asides: "(¼ cup)", "(optional)"
  s = s.replace(/\([^)]*\)/g, ' ');

  // Drop a leading quantity: digits, unicode fractions, slash fractions,
  // and simple ranges ("2 to 3", "2-3"). Built as an explicit numeric
  // pattern rather than a loose character class - a class containing
  // bare 't'/'o' characters (for matching the word "to") previously ate
  // the front of any following word starting with those letters, e.g.
  // "1 tbsp olive oil" -> "bsp olive oil" instead of "tbsp olive oil".
  const NC_NUM = '[\\d¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞/]+';
  s = s.replace(new RegExp(`^\\s*${NC_NUM}(?:\\s*(?:to|-|–)\\s*${NC_NUM})?\\s*`, 'i'), '');

  // Drop unit words
  const unitPattern = new RegExp(`\\b(${NC_UNIT_WORDS.join('|')})\\b`, 'gi');
  s = s.replace(unitPattern, ' ');

  // Drop generic hyphen-compound qualifiers before the single-word
  // filler pass, since some of those words (e.g. "free") would
  // otherwise survive as an orphaned token
  for (const pattern of NC_HYPHEN_COMPOUND_PATTERNS) {
    s = s.replace(pattern, ' ');
  }

  // Drop descriptor/filler words
  const fillerPattern = new RegExp(`\\b(${NC_FILLER_WORDS.join('|')})\\b`, 'gi');
  s = s.replace(fillerPattern, ' ');

  // Drop trailing prep-instruction clauses: ", cored and thinly sliced"
  s = s.split(',')[0];

  s = s.replace(/\s+/g, ' ').trim().toLowerCase();

  return s || rawText.trim().toLowerCase();
}

function ncCapitalize(text) {
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ============================================================
// 2. Search query + retailer URL generation - small, reusable,
//    no hardcoded per-ingredient URL table.
// ============================================================

function generateSearchQuery(normalized) {
  return normalized.trim();
}

function generateVoilaUrl(query) {
  return `https://voila.ca/products/search?q=${encodeURIComponent(query)}`;
}

function generateMetroUrl(query) {
  return `https://www.metro.ca/en/online-grocery/search?filter=${encodeURIComponent(query)}`;
}

// ============================================================
// 3. Small emoji lookup - cosmetic only, falls back to a plate
//    icon for anything not in the list. Not a product database.
// ============================================================

const NC_INGREDIENT_EMOJI = [
  [/\begg/i, '\ud83e\udd5a'],
  [/\bmilk/i, '\ud83e\udd5b'],
  [/\bgarlic/i, '\ud83e\uddc4'],
  [/\bolive oil|\boil\b/i, '\ud83e\uded2'],
  [/\bbutter/i, '\ud83e\uddc8'],
  [/\bcheese|\byogurt|\byoghurt/i, '\ud83e\uddc0'],
  [/\bchicken/i, '\ud83c\udf57'],
  [/\bbeef|\bsteak|\bground meat/i, '\ud83e\udd69'],
  [/\bfish|\bsalmon|\btuna/i, '\ud83d\udc1f'],
  [/\bshrimp|\bprawn/i, '\ud83e\udd90'],
  [/\bbread|\btoast|\bbun\b/i, '\ud83c\udf5e'],
  [/\brice/i, '\ud83c\udf5a'],
  [/\bpasta|\bnoodle|\bspaghetti/i, '\ud83c\udf5d'],
  [/\btomato/i, '\ud83c\udf45'],
  [/\bonion/i, '\ud83e\uddc5'],
  [/\bpotato/i, '\ud83e\udd54'],
  [/\bcarrot/i, '\ud83e\udd55'],
  [/\bapple/i, '\ud83c\udf4e'],
  [/\bbanana/i, '\ud83c\udf4c'],
  [/\blemon|\blime/i, '\ud83c\udf4b'],
  [/\bavocado/i, '\ud83e\udd51'],
  [/\bpepper\b|\bchili|\bchilli/i, '\ud83c\udf36\ufe0f'],
  [/\bbean/i, '\ud83e\udee0'],
  [/\blentil/i, '\ud83e\udee0'],
  [/\bchickpea/i, '\ud83e\udee0'],
  [/\bpeanut butter|\bnut butter/i, '\ud83e\udd5c'],
  [/\bnut\b|\balmond|\bwalnut|\bpecan/i, '\ud83e\udd5c'],
  [/\bhoney/i, '\ud83c\udf6f'],
  [/\bmaple syrup|\bsyrup/i, '\ud83c\udf6f'],
  [/\bsugar/i, '\ud83c\udf6c'],
  [/\bsalt/i, '\ud83e\uddc2'],
  [/\bflour/i, '\ud83c\udf3e'],
  [/\boat/i, '\ud83c\udf3e'],
  [/\bblueberr|\bstrawberr|\braspberr|\bberr/i, '\ud83e\uded0'],
  [/\bspinach|\bkale|\blettuce|\bgreens/i, '\ud83e\udd6c'],
  [/\bbroccoli|\bcauliflower/i, '\ud83e\udd66'],
  [/\bcinnamon|\bvanilla|\bspice/i, '\ud83c\udf3f'],
  [/\bcoconut/i, '\ud83e\udd65'],
  [/\bchocolate/i, '\ud83c\udf6b']
];

function ingredientEmoji(normalized) {
  for (const [regex, emoji] of NC_INGREDIENT_EMOJI) {
    if (regex.test(normalized)) return emoji;
  }
  return '\ud83e\udd58'; // generic plate/food fallback
}

// ============================================================
// 4. Detect the ingredient list on the page.
//    Finds the "Ingredients" heading and the following "Directions"
//    (or equivalent) heading, then collects every <li> that falls
//    between them in document order - this naturally covers grouped
//    ingredient lists ("Peanut butter caramel sauce:" / "Apple
//    nachos:") without picking up steps, tips, or nav items.
// ============================================================

function ncFindHeading(regex) {
  const headings = document.querySelectorAll('h1, h2, h3, h4');
  for (const h of headings) {
    if (regex.test(h.textContent.trim())) return h;
  }
  return null;
}

function extractIngredientListItems() {
  const startHeading = ncFindHeading(/^(ingredients|ingr[ée]dients)\b/i);
  if (!startHeading) return [];

  const stopHeading = ncFindHeading(/^(directions|method|instructions|steps|pr[ée]paration|[ée]tapes)\b/i);

  return Array.from(document.querySelectorAll('li')).filter(li => {
    const afterStart = !!(startHeading.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!afterStart) return false;

    if (stopHeading) {
      const beforeStop = !!(li.compareDocumentPosition(stopHeading) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (!beforeStop) return false;
    }

    const text = li.textContent.trim();
    return text.length > 0 && text.length < 200;
  });
}

// ============================================================
// 5. Make each ingredient <li> clickable in place.
// ============================================================

function decorateIngredientItem(li, index) {
  if (li.dataset.nutricanadaIngredient === 'true') return;

  const originalText = li.textContent.trim();
  if (!originalText) return;

  li.dataset.nutricanadaIngredient = 'true';
  li.dataset.nutricanadaOriginal = originalText;
  li.classList.add('nutricanada-ingredient-item');

  const normalized = normalizeIngredient(originalText);
  const emoji = ingredientEmoji(normalized);

  li.innerHTML = `
    <button class="nutricanada-ingredient-btn" type="button" data-ingredient-index="${index}">
      <span class="nutricanada-ingredient-emoji">${emoji}</span>
      <span class="nutricanada-ingredient-text">${escapeHtml(originalText)}</span>
    </button>
  `;
}

function initializeIngredientList() {
  const items = extractIngredientListItems();
  items.forEach((li, index) => decorateIngredientItem(li, index));

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.nutricanada-ingredient-btn');
    if (!btn) return;
    const li = btn.closest('li.nutricanada-ingredient-item');
    if (!li) return;
    showIngredientPopup(li.dataset.nutricanadaOriginal);
  });
}

// ============================================================
// 6. Open Food Facts lookup - real product matches only.
//
//    Legacy /cgi/search.pl is used because it's the only OFF endpoint
//    that supports free-text keyword search - the newer /api/v2/search
//    is filter-based only (by category/brand/label tag, not arbitrary
//    keywords: https://openfoodfacts.github.io/openfoodfacts-server/api/,
//    "Full-text search is not available in the v2 server-side API").
//    No API key required.
//
//    Two honest limitations worth noting:
//    - OFF asks integrations to send a descriptive User-Agent header,
//      but browser fetch() cannot set User-Agent (it's a forbidden
//      header) - the browser's own UA is sent instead. This is a
//      browser platform limit, not something worth routing around.
//    - OFF rate-limits search endpoints to 10 requests/minute/IP, which
//      is why this only fetches on click (never on page load) and
//      caches results per normalized ingredient for the tab session.
// ============================================================

/**
 * @typedef {Object} OffProduct
 * @property {string} [product_name]
 * @property {string} [brands]
 * @property {string} [categories]
 * @property {string} [code]           - barcode / OFF product id
 * @property {string} [url]            - OFF's own canonical product page URL
 * @property {string} [nutriscore_grade]
 * @property {string} [nutrition_grades] - older/fallback field name
 * @property {number} [nova_group]     - 1-4
 * @property {string} [image_front_small_url]
 * @property {string} [image_small_url]
 */

/**
 * @typedef {Object} OffSearchResponse
 * @property {number} [count]
 * @property {number} [page]
 * @property {number} [page_size]
 * @property {OffProduct[]} [products]
 */

/**
 * @typedef {Object} NcProduct
 * @property {string} name
 * @property {string} brand
 * @property {string|null} grade    - 'a'..'e' or null when unavailable
 * @property {number|null} nova     - 1..4 or null when unavailable
 * @property {string|null} image
 * @property {string} detailsUrl    - real OFF product page, never invented
 */

// Open Food Facts serves country-specific subdomains that filter results to
// products actually distributed in that country (e.g. ca.openfoodfacts.org
// -> Canada only), instead of world.openfoodfacts.org's global catalogue
// which mixes in products never sold here.
const NC_OFF_SEARCH_ENDPOINT = 'https://ca.openfoodfacts.org/cgi/search.pl';
const NC_PAGE_SIZE = 8;

// How many raw OFF results to pull per request BEFORE the ncIsRelevant
// filter runs. OFF sorts by popularity (unique_scans_n), so the true
// match for an ingredient isn't always in the first 8 most-scanned
// items - fetching a bigger pool per request gives the strict filter
// more to actually find a real match within, at no extra request cost
// (still one HTTP call per candidate/page - just a bigger page_size).
// Display pagination (NC_PAGE_SIZE, "Load more") is unaffected.
const NC_FETCH_POOL_SIZE = 24;

/** query -> { pages: NcProduct[][], hasMore: boolean } */
const ncProductCache = new Map();

// Guards against a slow response from ingredient A landing in the
// popup after the user has already clicked ingredient B.
let ncActiveQuery = null;

function ncIsValidGrade(grade) {
  return typeof grade === 'string' && /^[a-e]$/.test(grade.trim().toLowerCase());
}

function ncIsValidNova(nova) {
  const n = Number(nova);
  return Number.isInteger(n) && n >= 1 && n <= 4;
}

/** @param {OffProduct} p @returns {NcProduct} */
function ncMapProduct(p) {
  const grade = ncIsValidGrade(p.nutriscore_grade)
    ? p.nutriscore_grade.toLowerCase()
    : (ncIsValidGrade(p.nutrition_grades) ? p.nutrition_grades.toLowerCase() : null);

  return {
    name: p.product_name,
    brand: (p.brands || '').split(',')[0].trim(),
    grade,
    nova: ncIsValidNova(p.nova_group) ? Number(p.nova_group) : null,
    image: p.image_front_small_url || p.image_small_url || null,
    // Prefer OFF's own URL for this result; fall back to the standard
    // product-page pattern built from the real barcode OFF returned.
    // Never fabricated when neither is present.
    detailsUrl: p.url || (p.code ? `https://ca.openfoodfacts.org/product/${p.code}` : null)
  };
}

function ncEscapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Drops results that don't genuinely match the searched ingredient.
 *
 * This targets a specific, recurring failure mode: searching a plain
 * ingredient like "salt" or "almonds" was returning products that merely
 * *contain* or *mention* that word - "Fancy Whole Cashews with Sea Salt",
 * "Kettle Brand Krinkle Cut Pink Salt Potato Chips", "Veggie Crisps sea
 * salt" - none of which are actually salt. The word was present, but
 * only as one ingredient/flavour note buried inside a much longer,
 * different product.
 *
 * Three checks, all against product_name specifically (not categories -
 * OFF's crowd-tagged category field is exactly what let "Macadamia Nuts"
 * match a "salt" search with nothing to do with salt in its own name):
 *
 * 1. Whole-word matching, not substring - "top" must match the actual
 *    word "top", not "topping"/"stovetop".
 * 2. Every query word must be present, not just one.
 * 3. The name can only have a couple of words beyond the ingredient
 *    itself ("Sea Salt", "Kosher Salt", "Fine Sea Salt" all pass; an
 *    8-word chip-bag name with "salt" as one adjective among many does
 *    not). This is what actually distinguishes "this product IS the
 *    ingredient" from "this product happens to mention the ingredient" -
 *    the trade-off is that a real product with an unusually long/branded
 *    name can get filtered out too, which is the right side to err on
 *    for this feature (showing the wrong thing is worse than showing
 *    one fewer real thing).
 */
const NC_MAX_EXTRA_NAME_WORDS = 2;

/**
 * Strips a single trailing "s" so the relevance regex below can match
 * a query word against a product name regardless of which one is
 * singular/plural ("chickpeas" query vs "Chickpea Snack" product name,
 * as well as the already-handled "almond" query vs "Almonds" product).
 * Deliberately simple (no real stemming library) - good enough for the
 * common grocery-noun case, not a general-purpose stemmer.
 */
function ncSingularize(w) {
  return w.replace(/s$/i, '');
}

function ncIsRelevant(p, queryWords) {
  const name = (p.product_name || '').toLowerCase().trim();
  if (!name || !queryWords.length) return false;

  const allPresent = queryWords.every(w => {
    const stem = ncSingularize(w);
    return new RegExp(`\\b${ncEscapeRegex(stem)}s?\\b`, 'i').test(name);
  });
  if (!allPresent) return false;

  const nameWordCount = name.split(/\s+/).filter(Boolean).length;
  const extraWords = nameWordCount - queryWords.length;
  return extraWords <= NC_MAX_EXTRA_NAME_WORDS;
}

/**
 * Same relevance test as ncIsRelevant, but returns how many "extra"
 * words the product name has beyond the query (lower = closer match)
 * instead of a plain boolean, or null if it isn't relevant at all.
 * Used to rank an already-filtered result set so the tightest match
 * ("Sea Salt" for a "salt" search) sorts ahead of a looser one that
 * still passed the threshold ("Fine Kosher Salt Flakes").
 */
function ncRelevanceScore(p, queryWords) {
  const name = (p.product_name || '').toLowerCase().trim();
  if (!name || !queryWords.length) return null;

  const allPresent = queryWords.every(w => {
    const stem = ncSingularize(w);
    return new RegExp(`\\b${ncEscapeRegex(stem)}s?\\b`, 'i').test(name);
  });
  if (!allPresent) return null;

  const nameWordCount = name.split(/\s+/).filter(Boolean).length;
  const extraWords = nameWordCount - queryWords.length;
  return extraWords <= NC_MAX_EXTRA_NAME_WORDS ? extraWords : null;
}

/**
 * A normalized ingredient can still end up too specific for Open Food
 * Facts' free-text search to match anything (e.g. "soft non-hydrogenated
 * margarine" - three words ANDed together - found nothing, even though
 * plain "margarine" has thousands of matches). Rather than just failing,
 * build a ladder of progressively broader candidates by dropping leading
 * modifier words one at a time, keeping the trailing core noun phrase
 * intact ("non-hydrogenated margarine" -> "margarine", not the reverse -
 * English descriptive phrases put the head noun last).
 *
 * @param {string} normalized
 * @returns {string[]} candidates, most specific first
 */
function buildSearchCandidates(normalized) {
  const words = normalized.split(' ').filter(Boolean);
  const candidates = [];
  for (let i = 0; i < words.length; i++) {
    const candidate = words.slice(i).join(' ');
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  }
  return candidates.length ? candidates : [normalized];
}

/**
 * @param {string} query
 * @param {number} page - 1-based
 * @returns {Promise<{items: NcProduct[], hasMore: boolean}>}
 */
/**
 * Small delay helper for the retry below.
 * @param {number} ms
 */
function ncDelay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Fetches a URL via the background service worker instead of calling
 * fetch() directly. Content scripts run in the page's (canada.ca) security
 * context, so a direct fetch() to world.openfoodfacts.org gets blocked by
 * CORS even though it's listed in host_permissions — that grant only
 * applies to extension-privileged contexts like the background worker.
 * Returns a fetch-Response-like object so callers don't need to change.
 * @param {string} url
 * @returns {Promise<{ok: boolean, status: number, json: () => Promise<any>}>}
 */
function ncBackgroundFetch(url) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'NC_OFF_SEARCH', url }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response) {
        reject(new Error('No response from background script'));
        return;
      }
      if (response.networkError) {
        reject(new Error(response.message || 'Network error'));
        return;
      }
      resolve({
        ok: !!response.ok,
        status: response.status,
        json: async () => {
          if (response.parseError) {
            throw new Error('Open Food Facts response was not valid JSON');
          }
          return response.data;
        }
      });
    });
  });
}

/**
 * @param {string} query
 * @param {number} page - 1-based
 * @param {number} [attempt] - internal, for the single retry below
 * @returns {Promise<{items: NcProduct[], hasMore: boolean}>}
 */
async function fetchIngredientProducts(query, page, attempt) {
  attempt = attempt || 1;

  const params = new URLSearchParams({
    search_terms: query,
    search_simple: '1',
    action: 'process',
    json: '1',
    page: String(page),
    page_size: String(NC_FETCH_POOL_SIZE),
    sort_by: 'unique_scans_n'
  });

  const url = `${NC_OFF_SEARCH_ENDPOINT}?${params.toString()}`;
  let res;

  try {
    res = await ncBackgroundFetch(url);
  } catch (networkErr) {
    // fetch() itself threw - offline, DNS failure, CSP block, etc.
    console.error('[NutriCanada] Open Food Facts network error for', query, networkErr);
    if (attempt < 2) {
      await ncDelay(700);
      return fetchIngredientProducts(query, page, attempt + 1);
    }
    throw networkErr;
  }

  if (!res.ok) {
    // 429 = rate limited (OFF allows 10 search requests/min/IP), 503 =
    // OFF's own global rate-limit protection. Both are worth one retry
    // after a short pause rather than failing outright.
    console.error('[NutriCanada] Open Food Facts returned', res.status, 'for', query);
    if ((res.status === 429 || res.status === 503) && attempt < 2) {
      await ncDelay(1200);
      return fetchIngredientProducts(query, page, attempt + 1);
    }
    throw new Error(`Open Food Facts request failed (HTTP ${res.status})`);
  }

  /** @type {OffSearchResponse} */
  let data;
  try {
    data = await res.json();
  } catch (parseErr) {
    // OFF occasionally answers with an HTML page (maintenance/blocking)
    // instead of JSON even with a 200 status - surface this distinctly
    // so it's diagnosable from the console rather than a silent failure.
    console.error('[NutriCanada] Open Food Facts response was not valid JSON for', query, parseErr);
    throw new Error('Open Food Facts response was not valid JSON');
  }

  const rawProducts = Array.isArray(data.products) ? data.products : [];
  const queryWords = query.split(' ').filter(w => w.length > 2);

  const items = rawProducts
    .filter(p => p && p.product_name)
    .map(p => ({ p, score: queryWords.length ? ncRelevanceScore(p, queryWords) : 0 }))
    .filter(({ score }) => score !== null)
    // Closest match first (fewest extra words beyond the query), tied
    // matches keep OFF's own popularity order since Array#sort is stable.
    .sort((a, b) => a.score - b.score)
    .map(({ p }) => ncMapProduct(p));

  const totalCount = Number(data.count) || 0;
  const hasMore = page * NC_FETCH_POOL_SIZE < totalCount;

  return { items, hasMore };
}

/**
 * Tries each candidate query from most to least specific, stopping at
 * the first one that returns real (post-relevance-filter) results. A
 * candidate that errors out (network hiccup, rate limit) no longer
 * aborts the whole ladder - it's logged and the next candidate is
 * still tried, so one bad request doesn't sink an otherwise-findable
 * ingredient.
 * @param {string} normalized
 * @param {number} page
 * @returns {Promise<{items: NcProduct[], hasMore: boolean, matchedQuery: string}>}
 */
async function fetchWithFallback(normalized, page) {
  const candidates = buildSearchCandidates(normalized);
  let lastError = null;
  let hadSuccessfulResponse = false;

  for (const candidate of candidates) {
    try {
      const { items, hasMore } = await fetchIngredientProducts(candidate, page);
      hadSuccessfulResponse = true;
      if (items.length > 0) {
        return { items, hasMore, matchedQuery: candidate };
      }
    } catch (err) {
      lastError = err;
      console.error('[NutriCanada] candidate query failed:', candidate, err);
    }
  }

  // Every candidate either errored or came back empty. Only surface a
  // failure (vs. a clean "no results") if NOTHING ever got a real
  // response - if at least one request succeeded, even with zero
  // matches, that's a genuine "nothing found" rather than an error.
  if (!hadSuccessfulResponse && lastError) {
    throw lastError;
  }

  // Every candidate, down to the single core word, came back empty -
  // genuinely no matching products, not a query-phrasing problem.
  return { items: [], hasMore: false, matchedQuery: candidates[candidates.length - 1] };
}

// ============================================================
// 6b. Preferred shopping site - remembered per browser via
//    chrome.storage.local (same mechanism content.js/storage.js
//    already use for username/ratings - no new permission needed).
//
//    Feedback from mentor Louis Bastarache: "if a user clicks five
//    ingredients in a recipe, I don't think that he/she would like to
//    answer the same question five times in a row. Maybe that search
//    on OFF, Metro, Voila should be a parameter somewhere." This makes
//    "which store" a one-time choice instead of two equal buttons on
//    every single popup:
//      - Not set yet: both buttons shown, each with a small "always use
//        this" link, plus a neutral "always ask me" link so a user who
//        genuinely wants both every time isn't nagged again either.
//      - Set to 'voila'/'metro': that store gets one primary button;
//        the other store is still one click away as a smaller link, so
//        nothing is hidden, just de-prioritized. A "change" link resets
//        the preference to "not set" so it's never a permanent trap.
//      - Set to 'ask': behaves like "not set" for display, but the
//        banner isn't shown again, since the user already answered.
// ============================================================

const NC_STORE_PREF_KEY = 'nc_preferred_store';

async function ncGetStorePref() {
  const data = await chrome.storage.local.get([NC_STORE_PREF_KEY]);
  return data[NC_STORE_PREF_KEY] || null; // null = never chosen yet
}

async function ncSetStorePref(value) {
  await chrome.storage.local.set({ [NC_STORE_PREF_KEY]: value });
}

/** Builds the shopping section's inner HTML for the current preference. */
function ncRenderShoppingSection(pref, voilaUrl, metroUrl) {
  const stores = {
    voila: { label: 'Voil\u00e0', url: voilaUrl, btnClass: 'nutricanada-shop-btn-voila' },
    metro: { label: 'Metro', url: metroUrl, btnClass: 'nutricanada-shop-btn-metro' }
  };

  if (pref === 'voila' || pref === 'metro') {
    const primary = stores[pref];
    const other = stores[pref === 'voila' ? 'metro' : 'voila'];
    return `
      <div class="nutricanada-ingredient-shopping nutricanada-ingredient-shopping-single">
        <a class="nutricanada-shop-btn ${primary.btnClass}" href="${primary.url}" target="_blank" rel="noopener noreferrer">Search on ${primary.label}</a>
        <div class="nutricanada-shop-alt-row">
          <a class="nutricanada-shop-alt-link" href="${other.url}" target="_blank" rel="noopener noreferrer">Search on ${other.label} instead</a>
          <button type="button" class="nutricanada-shop-change-btn" id="nc-change-store-pref">Change</button>
        </div>
      </div>
    `;
  }

  // No preference yet (or user chose "always ask") - show both, same as
  // before, plus the one-time "remember my choice" affordance.
  const rememberRow = (pref === 'ask') ? '' : `
      <div class="nutricanada-shop-remember-row">
        <span>Prefer one store?</span>
        <button type="button" class="nutricanada-shop-remember-link" data-store="voila">Always use Voil\u00e0</button>
        <button type="button" class="nutricanada-shop-remember-link" data-store="metro">Always use Metro</button>
        <button type="button" class="nutricanada-shop-remember-link" data-store="ask">Ask me each time</button>
      </div>`;

  return `
    <div class="nutricanada-ingredient-shopping">
      <a class="nutricanada-shop-btn nutricanada-shop-btn-voila" href="${voilaUrl}" target="_blank" rel="noopener noreferrer">Search on Voil\u00e0</a>
      <a class="nutricanada-shop-btn nutricanada-shop-btn-metro" href="${metroUrl}" target="_blank" rel="noopener noreferrer">Search on Metro</a>
    </div>
    ${rememberRow}
  `;
}

function ncWireShoppingSection(container) {
  const rememberLinks = container.querySelectorAll('.nutricanada-shop-remember-link');
  rememberLinks.forEach(btn => {
    btn.addEventListener('click', async () => {
      await ncSetStorePref(btn.dataset.store);
      // Re-render just this section so the change is visible immediately,
      // without reloading the OFF product grid above it.
      const pref = await ncGetStorePref();
      container.innerHTML = ncRenderShoppingSection(pref, ncActiveVoilaUrl, ncActiveMetroUrl);
      ncWireShoppingSection(container);
    });
  });

  const changeBtn = container.querySelector('#nc-change-store-pref');
  if (changeBtn) {
    changeBtn.addEventListener('click', async () => {
      await ncSetStorePref(null);
      container.innerHTML = ncRenderShoppingSection(null, ncActiveVoilaUrl, ncActiveMetroUrl);
      ncWireShoppingSection(container);
    });
  }
}

// ============================================================
// 7. Popup UI - large product-card grid. Reuses the shared
//    #nutricanada-modal-root and closeModal() that content.js
//    already sets up, the same way the rating/comment/username
//    modals do (only one modal is ever open at a time).
// ============================================================

// Tracks the URLs for whichever ingredient's popup is currently open, so
// the shopping-section re-render above (after a preference change) always
// links to the right search, without threading extra params everywhere.
let ncActiveVoilaUrl = '';
let ncActiveMetroUrl = '';

async function showIngredientPopup(originalText) {
  const normalized = normalizeIngredient(originalText);
  const query = generateSearchQuery(normalized);
  const voilaUrl = generateVoilaUrl(query);
  const metroUrl = generateMetroUrl(query);
  const emoji = ingredientEmoji(normalized);

  ncActiveQuery = query;
  ncActiveVoilaUrl = voilaUrl;
  ncActiveMetroUrl = metroUrl;

  const storePref = await ncGetStorePref();

  let modalRoot = document.getElementById('nutricanada-modal-root');
  if (!modalRoot) {
    // Feedback section (and its shared modal root) may not have
    // finished injecting yet - create it if needed, without touching
    // anything the Ratings & Comments feature owns.
    modalRoot = document.createElement('div');
    modalRoot.id = 'nutricanada-modal-root';
    document.body.appendChild(modalRoot);
  }

  modalRoot.innerHTML = `
    <div class="nutricanada-modal-overlay" id="ingredient-modal-overlay">
      <div class="nutricanada-modal nutricanada-product-popup">
        <button class="nutricanada-modal-close" id="close-ingredient-modal">\u2715</button>
        <h2 class="nutricanada-modal-title">${emoji} ${escapeHtml(ncCapitalize(normalized))}</h2>
        <div class="nutricanada-selected-ingredient">Selected ingredient: <strong>${escapeHtml(ncCapitalize(normalized))}</strong></div>
        <div class="nutricanada-ingredient-source">From: ${escapeHtml(originalText)}</div>

        <div class="nutricanada-products-header">Products found on Open Food Facts Canada</div>
        <div class="nutricanada-products-slot" id="ingredient-products-slot">
          <div class="nutricanada-ingredient-loading">Loading products\u2026</div>
        </div>

        <div id="ingredient-shopping-slot"></div>
      </div>
    </div>
  `;

  const shoppingSlot = document.getElementById('ingredient-shopping-slot');
  shoppingSlot.innerHTML = ncRenderShoppingSection(storePref, voilaUrl, metroUrl);
  ncWireShoppingSection(shoppingSlot);

  document.getElementById('close-ingredient-modal').addEventListener('click', closeModal);
  document.getElementById('ingredient-modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'ingredient-modal-overlay') closeModal();
  });

  await loadIngredientProducts(query);
}

async function loadIngredientProducts(query) {
  const cached = ncProductCache.get(query);
  if (cached) {
    renderProductGrid(query, cached.pages.flat(), cached.hasMore, false, cached.matchedQuery);
    return;
  }

  try {
    const { items, hasMore, matchedQuery } = await fetchWithFallback(query, 1);
    if (ncActiveQuery !== query) return; // a different ingredient was clicked meanwhile

    ncProductCache.set(query, { pages: [items], hasMore, matchedQuery });
    renderProductGrid(query, items, hasMore, false, matchedQuery);
  } catch (err) {
    if (ncActiveQuery !== query) return;
    console.error('[NutriCanada] Open Food Facts lookup ultimately failed for', query, err);
    renderProductGrid(query, null, false, false); // null = request failed
  }
}

async function loadMoreIngredientProducts(query) {
  const cached = ncProductCache.get(query);
  const nextPage = cached ? cached.pages.length + 1 : 1;
  // Reuse whichever candidate query actually matched on page 1, rather
  // than re-running the whole fallback ladder for every extra page.
  const searchQuery = (cached && cached.matchedQuery) || query;

  renderProductGrid(query, cached ? cached.pages.flat() : [], true, true, searchQuery); // show loading-more state

  try {
    const { items, hasMore } = await fetchIngredientProducts(searchQuery, nextPage);
    if (ncActiveQuery !== query) return;

    const pages = cached ? [...cached.pages, items] : [items];
    ncProductCache.set(query, { pages, hasMore, matchedQuery: searchQuery });
    renderProductGrid(query, pages.flat(), hasMore, false, searchQuery);
  } catch (err) {
    if (ncActiveQuery !== query) return;
    // Keep whatever was already shown; just drop the "loading more" state
    // and stop offering Load more, rather than losing the visible results.
    renderProductGrid(query, cached ? cached.pages.flat() : [], false, false, searchQuery);
  }
}

function renderProductGrid(query, products, hasMore, isLoadingMore, matchedQuery) {
  const slot = document.getElementById('ingredient-products-slot');
  if (!slot) return; // popup was closed before the lookup finished

  if (products === null) {
    slot.innerHTML = `<div class="nutricanada-ingredient-empty">Unable to load Open Food Facts products.<br>Please try again.</div>`;
    return;
  }

  if (products.length === 0) {
    slot.innerHTML = `<div class="nutricanada-ingredient-empty">No matching products found on Open Food Facts.</div>`;
    return;
  }

  // Be transparent when the fallback ladder had to broaden the search
  // term to find anything (e.g. "soft non-hydrogenated margarine" ->
  // showing results for "margarine") rather than silently substituting.
  const fallbackNote = (matchedQuery && matchedQuery !== query)
    ? `<div class="nutricanada-search-fallback-note">Showing results for "${escapeHtml(matchedQuery)}"</div>`
    : '';

  slot.innerHTML = `
    ${fallbackNote}
    <div class="nutricanada-product-grid">
      ${products.map(p => `
        <div class="nutricanada-product-card">
          <div class="nutricanada-product-card-image">
            ${p.image
              ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy">`
              : `<div class="nutricanada-product-card-image-fallback">\ud83c\udf7d\ufe0f</div>`}
          </div>
          <div class="nutricanada-product-card-body">
            <div class="nutricanada-product-card-name">${escapeHtml(p.name)}</div>
            <div class="nutricanada-product-card-brand">${escapeHtml(p.brand || 'Unknown brand')}</div>
            <div class="nutricanada-product-card-badges">
              ${p.grade
                ? `<span class="nutricanada-nutriscore nutricanada-nutriscore-${p.grade}">Nutri-Score ${p.grade.toUpperCase()}</span>`
                : `<span class="nutricanada-nutriscore nutricanada-nutriscore-unknown">Nutri-Score: Not available</span>`}
              ${p.nova
                ? `<span class="nutricanada-nova nutricanada-nova-${p.nova}">NOVA ${p.nova}</span>`
                : `<span class="nutricanada-nova nutricanada-nova-unknown">NOVA: Not available</span>`}
            </div>
            ${p.detailsUrl
              ? `<a class="nutricanada-off-link" href="${escapeHtml(p.detailsUrl)}" target="_blank" rel="noopener noreferrer">View Open Food Facts details \u2192</a>`
              : ''}
          </div>
        </div>
      `).join('')}
    </div>
    ${isLoadingMore ? `<div class="nutricanada-ingredient-loading">Loading more\u2026</div>` : ''}
    ${(!isLoadingMore && hasMore) ? `<button class="nutricanada-button-secondary nutricanada-load-more-btn" id="load-more-products">Load more</button>` : ''}
  `;

  const loadMoreBtn = document.getElementById('load-more-products');
  if (loadMoreBtn) {
    loadMoreBtn.addEventListener('click', () => loadMoreIngredientProducts(query));
  }
}

// ============================================================
// Init - independent of content.js's own init, reuses isRecipePage()
// ============================================================

function initializeIngredientFeature() {
  if (!isRecipePage()) return;
  initializeIngredientList();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeIngredientFeature);
} else {
  initializeIngredientFeature();
}

// ============================================================
// Test hook - CommonJS export for the Jest suite (tests/).
// `module` doesn't exist in a browser content-script context, so this
// block is a complete no-op there; it only runs under Node/Jest.
// ============================================================
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeIngredient, ncCapitalize, generateSearchQuery,
    generateVoilaUrl, generateMetroUrl, ingredientEmoji,
    ncIsValidGrade, ncIsValidNova, ncMapProduct, ncEscapeRegex,
    ncIsRelevant, ncRelevanceScore, ncSingularize, buildSearchCandidates, ncGetStorePref, ncSetStorePref,
    ncRenderShoppingSection,
    // Network/retry layer - added for tests/network-retry.test.js
    fetchIngredientProducts, fetchWithFallback, ncBackgroundFetch, ncDelay
  };
}
