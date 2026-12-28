const maxEntries = 64;
const maxEntryBytes = 128 * 1024;

export function createCatalogListCache(ttlMs: number) {
  const entries = new Map<string, { body: Promise<string>; expiresAt: number }>();

  return function cachedList(key: string, load: () => Promise<string>): Promise<string> {
    if (ttlMs === 0) return load();
    const started = performance.now();
    const previous = entries.get(key);
    if (previous && previous.expiresAt > started) return previous.body;
    entries.delete(key);
    if (entries.size >= maxEntries) {
      const oldest = entries.keys().next();
      if (!oldest.done) entries.delete(oldest.value);
    }

    const entry = { body: load(), expiresAt: Infinity };
    entries.set(key, entry);
    const removeEntry = () => {
      if (entries.get(key) === entry) entries.delete(key);
    };
    void entry.body.then((body) => {
      entry.expiresAt = started + ttlMs;
      if (Buffer.byteLength(body) > maxEntryBytes) removeEntry();
    }, removeEntry);
    return entry.body;
  };
}
