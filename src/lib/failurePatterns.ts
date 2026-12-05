export const patternLabels = {
  timeout: "Timeout", expression: "Expression", command: "Missing command", permission: "Permissions",
  file: "Missing file", dependency: "Dependency", credentials: "Credentials", tests: "Test assertion",
  interrupted: "Interrupted process",
} as const;
export type FailureCategory = keyof typeof patternLabels;

const key = "vizu-four:failure-category-counts:v1";
type Counts = Partial<Record<FailureCategory, number>>;
let tabState: string | null = null;
const seen = { tab: new Set<string>(), browser: new Set<string>() };

function known(value: unknown): value is FailureCategory {
  return typeof value === "string" && Object.hasOwn(patternLabels, value);
}

export function patternSnapshot(tabOnly: boolean): string | null {
  if (tabOnly) return tabState;
  try { return window.localStorage.getItem(key); } catch { return null; }
}

export function readPatterns(raw: string | null): { enabled: boolean; counts: Counts } {
  const counts: Counts = {};
  try {
    const data = JSON.parse(raw ?? "null");
    if (typeof data?.enabled === "boolean" && data.counts && typeof data.counts === "object") {
      for (const [category, n] of Object.entries(data.counts)) {
        if (known(category) && typeof n === "number" && Number.isSafeInteger(n) && n > 0) counts[category] = n;
      }
      return { enabled: data.enabled, counts };
    }
  } catch { /* Old or unavailable browser storage starts with collection off. */ }
  return { enabled: false, counts };
}

export function subscribePatterns(update: () => void) {
  window.addEventListener(key, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(key, update);
    window.removeEventListener("storage", update);
  };
}

function write(tabOnly: boolean, value: string | null) {
  if (tabOnly) tabState = value;
  else if (value === null) window.localStorage.removeItem(key);
  else window.localStorage.setItem(key, value);
  window.dispatchEvent(new Event(key));
}

// Serialize read-modify-write across tabs on HTTPS and loopback when Web Locks are available.
async function mutate(tabOnly: boolean, action: () => void) {
  try {
    if (!tabOnly && navigator.locks) await navigator.locks.request(key, action);
    else action();
    return true;
  } catch { return false; }
}

export function setPatternConsent(tabOnly: boolean, enabled: boolean) {
  return mutate(tabOnly, () => {
    const { counts } = readPatterns(patternSnapshot(tabOnly));
    write(tabOnly, JSON.stringify({ enabled, counts }));
  });
}

export function forgetPatterns(tabOnly: boolean) {
  return mutate(tabOnly, () => {
    write(tabOnly, null);
    seen[tabOnly ? "tab" : "browser"].clear();
  });
}

export function observeFailure(tabOnly: boolean, occurrence: string, categories: readonly unknown[]) {
  return mutate(tabOnly, () => {
    const state = readPatterns(patternSnapshot(tabOnly));
    const observed = seen[tabOnly ? "tab" : "browser"];
    if (!state.enabled || observed.has(occurrence)) return;
    const recognized = new Set(categories.filter(known));
    if (!recognized.size) return;
    for (const category of recognized) {
      state.counts[category] = Math.min(Number.MAX_SAFE_INTEGER, (state.counts[category] ?? 0) + 1);
    }
    write(tabOnly, JSON.stringify(state));
    // Occurrence identifiers stay in memory and only deduplicate visits within this page lifetime.
    observed.add(occurrence);
    if (observed.size > 2048) observed.delete(observed.values().next().value!);
  });
}
