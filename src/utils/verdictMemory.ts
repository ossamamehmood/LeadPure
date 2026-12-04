// Verdict memory (display only). Remembers when an address was last proven SAFE in
// this browser so an UNKNOWN on a later check can show that context. It never
// changes, replaces or softens a fresh verdict.
const KEY = 'leadpure_verdict_memory_v1';
const MAX_ENTRIES = 20000;

type MemoryMap = Record<string, string>; // email -> ISO date last verified SAFE

let cache: MemoryMap | null = null;

function load(): MemoryMap {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? (JSON.parse(raw) as MemoryMap) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function save(map: MemoryMap) {
  try {
    const entries = Object.entries(map);
    if (entries.length > MAX_ENTRIES) {
      entries.sort((a, b) => (a[1] < b[1] ? 1 : -1));
      map = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
    }
    cache = map;
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    /* storage full or unavailable: memory is optional */
  }
}

export function rememberSafeVerdicts(rows: Array<{ email?: string; status?: string; verdict?: string }>) {
  const map = load();
  const now = new Date().toISOString();
  let changed = false;
  for (const r of rows) {
    const email = String(r?.email || '').trim().toLowerCase();
    const v = String(r?.status || r?.verdict || '').toUpperCase();
    if (email && v === 'SAFE') {
      map[email] = now;
      changed = true;
    }
  }
  if (changed) save(map);
}

export function previousSafeDate(email: string | undefined): string | null {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return null;
  return load()[key] || null;
}
