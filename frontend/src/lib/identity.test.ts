import { resolveClientName, sanitizeName } from './identity';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe('resolveClientName', () => {
  it('uses ?name= from the URL and remembers it', () => {
    const s = memoryStorage();
    expect(resolveClientName('?name=Alice', s)).toBe('Alice');
    expect(resolveClientName('', s)).toBe('Alice');
  });

  it('sanitises the URL name', () => {
    expect(resolveClientName('?name=%3Cb%3EEve%3C%2Fb%3E', memoryStorage())).toBe('bEveb');
  });

  it('ignores an unusable URL name and generates one', () => {
    expect(resolveClientName('?name=%3C%3E', memoryStorage())).toMatch(/^User-[0-9A-F]{4}$/);
  });

  it('generates a name once per tab and reuses it', () => {
    const s = memoryStorage();
    const first = resolveClientName('', s);
    expect(first).toMatch(/^User-/);
    expect(resolveClientName('', s)).toBe(first);
  });

  it('different tabs (separate storage) get different identities', () => {
    const names = new Set(Array.from({ length: 20 }, () => resolveClientName('', memoryStorage())));
    expect(names.size).toBeGreaterThan(1);
  });
});

describe('sanitizeName', () => {
  it('limits length to 40', () => expect(sanitizeName('x'.repeat(60))).toHaveLength(40));
  it('keeps letters, digits, spaces and _.-', () => expect(sanitizeName('Tab A_1.b-2')).toBe('Tab A_1.b-2'));
});
