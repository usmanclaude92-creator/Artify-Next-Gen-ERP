/**
 * Demo data lives partly in the browser: some module stores save their state to localStorage under
 * `artify_*` keys (any letter case) and read it back on load. This clears all of that so every
 * module returns to its seed data. Theme and language are preferences, not demo data, so they stay.
 */
const KEEP = new Set(['artify_erp_theme', 'artify_erp_locale', 'artify_erp_header_pinned']);

export const isDemoDataKey = (key: string): boolean => {
  const k = key.toLowerCase();
  return k.startsWith('artify_') && !KEEP.has(k);
};

/** Removes saved demo data and returns how many entries were cleared. */
export function resetDemoData(storage: Storage = localStorage): number {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && isDemoDataKey(key)) keys.push(key);
  }
  keys.forEach(key => storage.removeItem(key));
  return keys.length;
}
