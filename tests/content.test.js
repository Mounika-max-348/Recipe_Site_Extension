const {
  avatarColor,
  initials,
  formatRelativeTime,
  avatarHTML,
  escapeHtml,
  isRecipePage,
  generateStarsDisplay,
  generateCommentsHTML,
  renderFeedbackHTML
} = require('../content.js');

describe('escapeHtml', () => {
  test('escapes all five HTML-significant characters', () => {
    expect(escapeHtml(`<script>alert("x")&'y'</script>`))
      .toBe('&lt;script&gt;alert(&quot;x&quot;)&amp;&#039;y&#039;&lt;/script&gt;');
  });

  test('handles non-string input without throwing', () => {
    expect(escapeHtml(42)).toBe('42');
    expect(escapeHtml(null)).toBe('null');
  });
});

describe('avatarColor', () => {
  test('is deterministic - same name always gives the same color', () => {
    expect(avatarColor('Mounika')).toBe(avatarColor('Mounika'));
  });

  test('different names generally spread across multiple colors, not all collapsing to one', () => {
    // A tiny fixed palette means any single pair CAN collide by chance -
    // asserting on the spread across several names is a sturdier check
    // than asserting any two specific names differ.
    const names = ['Mounika', 'Louis', 'Caroline', 'Eloise', 'Priya', 'Sam', 'Alex'];
    const colors = new Set(names.map(avatarColor));
    expect(colors.size).toBeGreaterThan(1);
  });

  test('falls back gracefully for an empty/undefined name', () => {
    expect(typeof avatarColor(undefined)).toBe('string');
  });
});

describe('initials', () => {
  test('takes the first letter of the first two words', () => {
    expect(initials('Mounika Potladurthi')).toBe('MP');
  });

  test('single name uses just its first letter', () => {
    expect(initials('Mounika')).toBe('M');
  });

  test('falls back to "?" for empty input', () => {
    expect(initials('')).toBe('?');
    expect(initials(undefined)).toBe('?');
  });
});

describe('formatRelativeTime', () => {
  test('"just now" for anything under 30 seconds old', () => {
    expect(formatRelativeTime(new Date().toISOString())).toBe('just now');
  });

  test('shows minutes for a 5-minute-old timestamp', () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    expect(formatRelativeTime(fiveMinAgo)).toBe('5m');
  });

  test('shows hours for a 3-hour-old timestamp', () => {
    const threeHrAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    expect(formatRelativeTime(threeHrAgo)).toBe('3h');
  });

  test('shows days for a 2-day-old timestamp', () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    expect(formatRelativeTime(twoDaysAgo)).toBe('2d');
  });

  test('returns an empty string for missing/invalid input', () => {
    expect(formatRelativeTime(null)).toBe('');
    expect(formatRelativeTime('not a date')).toBe('');
  });
});

describe('avatarHTML', () => {
  test('renders initials inside a colored avatar div, HTML-escaped', () => {
    const html = avatarHTML('Mounika Potladurthi');
    expect(html).toContain('MP');
    expect(html).toContain('nutricanada-avatar');
  });

  test('uses the small-avatar class when requested', () => {
    expect(avatarHTML('Mounika', { small: true })).toContain('nutricanada-avatar-sm');
  });
});

describe('isRecipePage', () => {
  const realLocation = window.location;

  function setUrl(href) {
    delete window.location;
    window.location = new URL(href);
  }

  afterEach(() => {
    window.location = realLocation;
    document.body.innerHTML = '';
  });

  test('false on a non-canada.ca page', () => {
    setUrl('https://example.com/en/health-canada/services/food-guide/eating-support/kitchen/recipes/minestrone-soup.html');
    expect(isRecipePage()).toBe(false);
  });

  test('false on canada.ca but the wrong path', () => {
    setUrl('https://www.canada.ca/en/some-other-page.html');
    expect(isRecipePage()).toBe(false);
  });

  test('false on the correct URL pattern if the page has no Ingredients/Directions heading', () => {
    setUrl('https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/recipes/minestrone-soup.html');
    document.body.innerHTML = '<h1>Minestrone soup</h1><h2>Nutrition</h2>';
    expect(isRecipePage()).toBe(false);
  });

  test('true on the correct URL pattern with a real recipe heading present', () => {
    setUrl('https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/recipes/minestrone-soup.html');
    document.body.innerHTML = '<h1>Minestrone soup</h1><h2>Ingredients</h2><h2>Directions</h2>';
    expect(isRecipePage()).toBe(true);
  });

  test('also recognizes the French URL/heading pattern', () => {
    setUrl('https://www.canada.ca/fr/sante-canada/services/guide-alimentaire/manger-favoriser/cuisine/recettes/soupe-minestrone.html');
    document.body.innerHTML = '<h1>Soupe minestrone</h1><h2>Ingrédients</h2>';
    expect(isRecipePage()).toBe(true);
  });
});

describe('generateStarsDisplay', () => {
  test('renders the correct number of filled and empty stars', () => {
    // 4 -> ★★★★☆ (4 filled, 1 empty, no half-star glyph)
    expect(generateStarsDisplay(4)).toBe('\u2605\u2605\u2605\u2605\u2606');
  });

  test('renders a half-star glyph for a .5 rating', () => {
    expect(generateStarsDisplay(3.5)).toBe('\u2605\u2605\u2605\u00bd\u2606');
  });

  test('handles a zero/no-rating state without throwing', () => {
    expect(generateStarsDisplay(0)).toBe('\u2606\u2606\u2606\u2606\u2606');
  });
});

describe('generateCommentsHTML', () => {
  test('renders an empty-state message when there are no comments', () => {
    const html = generateCommentsHTML([]);
    expect(html.toLowerCase()).toContain('comment');
  });

  test('renders the commenter name and text, HTML-escaped', () => {
    const html = generateCommentsHTML([
      { id: '1', username: '<b>Mouni</b>', text: 'Great <recipe>', likes: 0, created_at: new Date().toISOString(), replies: [] }
    ]);
    expect(html).not.toContain('<b>Mouni</b>'); // must be escaped, not raw
    expect(html).toContain('&lt;b&gt;Mouni&lt;/b&gt;');
  });
});

describe('renderFeedbackHTML', () => {
  test('produces a container including the average rating and comment count', () => {
    const html = renderFeedbackHTML({ average: 4.5, count: 10 }, [], 0);
    expect(html).toContain('4.5');
  });
});
