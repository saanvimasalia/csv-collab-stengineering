const STORAGE_KEY = 'csvcollab.clientName';

/** Same rule as the server: short and printable. */
export function sanitizeName(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 40);
}

function randomSuffix(): string {
  return Math.random().toString(16).slice(2, 6).toUpperCase().padEnd(4, '0');
}

/**
 * Each browser tab gets its own display name (there is no login).
 * - `?name=Alice` in the URL sets it explicitly (handy for demos).
 * - Otherwise a name is generated once and kept in sessionStorage, which is per tab,
 *   so two tabs show up as two different users.
 */
export function resolveClientName(search: string, storage: Pick<Storage, 'getItem' | 'setItem'>): string {
  const fromUrl = new URLSearchParams(search).get('name');
  if (fromUrl) {
    const clean = sanitizeName(fromUrl);
    if (clean) {
      storage.setItem(STORAGE_KEY, clean);
      return clean;
    }
  }
  const stored = storage.getItem(STORAGE_KEY);
  if (stored) return stored;
  const generated = `User-${randomSuffix()}`;
  storage.setItem(STORAGE_KEY, generated);
  return generated;
}
