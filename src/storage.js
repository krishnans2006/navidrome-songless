import { DEFAULT_DURATIONS, DEFAULT_FILTERS, validDurations } from './catalog.js';

const CONNECTION = 'navidrome-songless.connection';
const SETTINGS = 'navidrome-songless.settings';

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? {};
  } catch {
    return {};
  }
}

function write(key, value) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current session still works if browser storage is unavailable.
  }
}

export function loadSettings() {
  const saved = read(SETTINGS);
  const { starred: savedStarredFilter, ...savedFilters } = saved.filters ?? {};
  let { weighting } = saved;
  if (weighting === 'most') weighting = 3;
  if (weighting === 'least') weighting = -3;
  return {
    filters: {
      ...DEFAULT_FILTERS,
      ...savedFilters,
      favoritesOnly: savedFilters.favoritesOnly ?? savedStarredFilter ?? DEFAULT_FILTERS.favoritesOnly,
    },
    durations: validDurations(saved.durations) ? saved.durations : [...DEFAULT_DURATIONS],
    volume: typeof saved.volume === 'number' && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : 0.7,
    weighting: Number.isInteger(weighting) && Math.abs(weighting) <= 3 ? weighting : 0,
    searchMode: saved.searchMode === 'library' ? 'library' : 'global',
  };
}

export function saveSettings(settings) {
  write(SETTINGS, settings);
}

export function loadConnection() {
  return read(CONNECTION);
}

export function saveConnection({ url, username, method, keySupported, secret }, remember) {
  write(CONNECTION, { url, username, method, keySupported, ...(remember && { secret }) });
}

export function forgetSecret() {
  const { secret, ...connection } = loadConnection();
  if (secret) write(CONNECTION, connection);
}

export function forgetConnection() {
  write(CONNECTION);
}
