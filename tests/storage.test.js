const { _parseArray, _round1, _genId, _toDisplayComment } = require('../storage.js');

describe('_parseArray', () => {
  test('passes an actual array straight through', () => {
    expect(_parseArray([1, 2, 3])).toEqual([1, 2, 3]);
  });

  test('parses a JSON-string array (how Supabase can return a jsonb column)', () => {
    expect(_parseArray('[{"a":1}]')).toEqual([{ a: 1 }]);
  });

  test('returns [] for a JSON string that is not an array', () => {
    expect(_parseArray('{"a":1}')).toEqual([]);
  });

  test('returns [] for malformed JSON instead of throwing', () => {
    expect(_parseArray('not json at all')).toEqual([]);
  });

  test('returns [] for null/undefined/other types', () => {
    expect(_parseArray(null)).toEqual([]);
    expect(_parseArray(undefined)).toEqual([]);
    expect(_parseArray(42)).toEqual([]);
  });
});

describe('_round1', () => {
  test('rounds to one decimal place', () => {
    expect(_round1(4.666)).toBe(4.7);
    expect(_round1(3.0)).toBe(3);
    expect(_round1(3.14159)).toBe(3.1);
  });
});

describe('_genId', () => {
  test('generates a non-empty id', () => {
    expect(typeof _genId()).toBe('string');
    expect(_genId().length).toBeGreaterThan(0);
  });

  test('generates a different id on each call', () => {
    const ids = new Set(Array.from({ length: 20 }, () => _genId()));
    expect(ids.size).toBe(20);
  });
});

describe('_toDisplayComment', () => {
  test('maps a stored comment (Supabase shape) to the shape content.js renders', () => {
    const stored = {
      id: 'abc123',
      name: 'Mouni',
      comment: 'Loved this recipe!',
      likes: 3,
      created_at: '2026-08-01T00:00:00.000Z',
      replies: [{ name: 'Louis', comment: 'Great feedback!' }]
    };
    expect(_toDisplayComment(stored)).toEqual({
      id: 'abc123',
      username: 'Mouni',
      text: 'Loved this recipe!',
      likes: 3,
      created_at: '2026-08-01T00:00:00.000Z',
      replies: [{ username: 'Louis', text: 'Great feedback!' }]
    });
  });

  test('defaults likes to 0 and replies to [] when absent', () => {
    const stored = { id: '1', name: 'Anon', comment: 'Hi', created_at: 'now' };
    const result = _toDisplayComment(stored);
    expect(result.likes).toBe(0);
    expect(result.replies).toEqual([]);
  });
});
