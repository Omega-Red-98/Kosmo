/**
 * storage.js — Isolated persistence, schema migrations, local-date streak engine,
 * JSON backup validation, and offline-first Firebase Firestore cloud sync for Kosmo.
 *
 * All localStorage and Firestore reads/writes live exclusively in this module so UI code
 * stays decoupled from storage and cloud transport details.
 */

import { FIREBASE_CONFIG, isFirebaseConfigured } from './config.js';

export const STORAGE_KEY = 'living_dashboard_data';
export const SYNC_META_KEY = 'living_dashboard_sync_meta';
export const CURRENT_SCHEMA_VERSION = 1;
const FIREBASE_SDK_VERSION = '11.6.1';
const MAX_FIRESTORE_DOC_BYTES = 950 * 1024; // Safety headroom under Firestore 1 MiB limit
const SYNC_DEBOUNCE_MS = 800;

export const VALID_THEMES = ['auto', 'morning', 'day', 'sunset', 'night'];
export const VALID_HORIZONS = ['day', 'week', 'month', 'year'];
export const VALID_ENERGIES = ['deep-focus', 'low-energy', 'casual'];
export const VALID_ENERGY_FILTERS = ['all', ...VALID_ENERGIES];
export const VALID_LIBRARY_TYPES = ['link', 'image', 'read', 'video'];
export const VALID_PANELS = ['tasks', 'library'];

/**
 * Generates a stable RFC4122 v4 UUID using crypto.randomUUID with a safe fallback.
 * @returns {string}
 */
export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Returns local calendar date formatted as YYYY-MM-DD.
 * Never uses UTC toISOString() so midnight boundaries always align with the user's clock.
 * @param {Date} [date]
 * @returns {string}
 */
export function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds (or subtracts) calendar days to a local YYYY-MM-DD string safely across DST/month boundaries.
 * @param {string} dateStr - Local date in YYYY-MM-DD format
 * @param {number} deltaDays
 * @returns {string}
 */
export function addDaysToLocalDate(dateStr, deltaDays) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!match) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + deltaDays);
    return getLocalDateString(fallback);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const shifted = new Date(year, month, day + deltaDays, 12, 0, 0);
  return getLocalDateString(shifted);
}

/**
 * Validates whether a string is a local YYYY-MM-DD date string.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isLocalDateString(value) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(y, m - 1, d, 12, 0, 0);
  return check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d;
}

/**
 * Normalizes and validates an external HTTP(S) URL.
 * Auto-prepends https:// if missing; rejects non-http(s) protocols (e.g. javascript:, data:).
 * @param {string} raw
 * @returns {{ ok: boolean, url: string, error?: string }}
 */
export function normalizeSafeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { ok: false, url: '', error: 'URL cannot be empty.' };
  }
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, url: '', error: 'Only http:// and https:// URLs are allowed.' };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      if (parsed.hostname !== 'localhost') {
        return { ok: false, url: '', error: 'Please enter a valid web address.' };
      }
    }
    return { ok: true, url: parsed.href };
  } catch {
    return { ok: false, url: '', error: 'Please enter a valid URL.' };
  }
}

/**
 * Validates an image data URL produced by canvas compression (JPEG/WebP/PNG only).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSafeImageDataUrl(value) {
  if (typeof value !== 'string') return false;
  return /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(value);
}

/**
 * Calculates consecutive local-day streak ending at today (or yesterday if today not yet logged).
 * @param {string[]} history
 * @param {string} [today]
 * @returns {{ count: number, lastCompletedDate: string | null, history: string[] }}
 */
export function computeStreak(history, today = getLocalDateString()) {
  const uniqueValid = Array.from(
    new Set((Array.isArray(history) ? history : []).filter((d) => isLocalDateString(d) && d <= today))
  ).sort();

  if (uniqueValid.length === 0) {
    return { count: 0, lastCompletedDate: null, history: [] };
  }

  const dateSet = new Set(uniqueValid);
  const yesterday = addDaysToLocalDate(today, -1);
  const lastCompletedDate = uniqueValid[uniqueValid.length - 1];

  let cursor = null;
  if (dateSet.has(today)) {
    cursor = today;
  } else if (dateSet.has(yesterday)) {
    cursor = yesterday;
  }

  let count = 0;
  while (cursor && dateSet.has(cursor)) {
    count += 1;
    cursor = addDaysToLocalDate(cursor, -1);
  }

  // Keep last 400 days of history to remain lean in localStorage
  const trimmedHistory = uniqueValid.slice(-400);
  return { count, lastCompletedDate, history: trimmedHistory };
}

/**
 * Creates a clean empty state object at CURRENT_SCHEMA_VERSION.
 * @returns {object}
 */
export function createEmptyState() {
  const now = new Date().toISOString();
  const today = getLocalDateString();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    settings: {
      themeMode: 'auto',
      activeHorizon: 'day',
      activePanel: 'tasks',
      energyFilter: 'all',
    },
    streak: {
      count: 0,
      lastCompletedDate: null,
      history: [],
    },
    tasks: [],
    library: [],
    meta: {
      initializedAt: now,
      lastOpenedDate: today,
    },
  };
}

/**
 * Creates realistic starter data ONLY when localStorage is completely empty on first launch.
 * @returns {object}
 */
function createSeedData() {
  const now = Date.now();
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString();
  const today = getLocalDateString();
  const yesterday = addDaysToLocalDate(today, -1);

  const state = createEmptyState();
  state.streak = computeStreak([yesterday], today);
  state.tasks = [
    {
      id: generateUUID(),
      title: 'Sketch 3 layout ideas for the weekend project',
      horizon: 'day',
      completed: false,
      completedAt: null,
      energy: 'deep-focus',
      rolledToTomorrowDate: null,
      createdAt: iso(-3600 * 1000 * 3),
      updatedAt: iso(-3600 * 1000 * 3),
      deleted: false,
    },
    {
      id: generateUUID(),
      title: 'Water plants and clear desk surface',
      horizon: 'day',
      completed: false,
      completedAt: null,
      energy: 'low-energy',
      rolledToTomorrowDate: null,
      createdAt: iso(-3600 * 1000 * 2),
      updatedAt: iso(-3600 * 1000 * 2),
      deleted: false,
    },
    {
      id: generateUUID(),
      title: 'Organize saved links and archive finished sprints',
      horizon: 'week',
      completed: false,
      completedAt: null,
      energy: 'casual',
      rolledToTomorrowDate: null,
      createdAt: iso(-86400 * 1000 * 2),
      updatedAt: iso(-86400 * 1000 * 2),
      deleted: false,
    },
    {
      id: generateUUID(),
      title: 'Plan a quiet offline Sunday reset routine',
      horizon: 'month',
      completed: false,
      completedAt: null,
      energy: 'low-energy',
      rolledToTomorrowDate: null,
      createdAt: iso(-86400 * 1000 * 5),
      updatedAt: iso(-86400 * 1000 * 5),
      deleted: false,
    },
    {
      id: generateUUID(),
      title: 'Ship a personal tool you use every single day',
      horizon: 'year',
      completed: false,
      completedAt: null,
      energy: 'deep-focus',
      rolledToTomorrowDate: null,
      createdAt: iso(-86400 * 1000 * 14),
      updatedAt: iso(-86400 * 1000 * 14),
      deleted: false,
    },
  ];

  state.library = [
    {
      id: generateUUID(),
      type: 'link',
      title: 'MDN Progressive Web Apps Guide',
      url: 'https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps',
      content: '',
      imageSource: null,
      badges: ['reference', 'pwa'],
      energy: 'deep-focus',
      createdAt: iso(-86400 * 1000 * 12),
      updatedAt: iso(-86400 * 1000 * 12),
      deleted: false,
    },
    {
      id: generateUUID(),
      type: 'read',
      title: 'Note on Calm Software',
      url: '',
      content:
        'Good personal tools feel like a sunlit desk: clear hierarchy, tactile feedback, zero nagging notifications, and instant recall when you need an old thought again.',
      imageSource: null,
      badges: ['design', 'notes'],
      energy: 'low-energy',
      createdAt: iso(-86400 * 1000 * 7),
      updatedAt: iso(-86400 * 1000 * 7),
      deleted: false,
    },
    {
      id: generateUUID(),
      type: 'video',
      title: 'Lofi Ambient Focus Session',
      url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
      content: '',
      imageSource: null,
      badges: ['focus', 'ambient'],
      energy: 'casual',
      createdAt: iso(-86400 * 1000 * 4),
      updatedAt: iso(-86400 * 1000 * 4),
      deleted: false,
    },
  ];

  return state;
}

/**
 * Safely normalizes a single task record, backfilling any missing fields.
 * @param {any} rawTask
 * @param {string} fallbackNow
 * @returns {object | null}
 */
function normalizeTask(rawTask, fallbackNow) {
  if (!rawTask || typeof rawTask !== 'object') return null;
  const title = typeof rawTask.title === 'string' ? rawTask.title.trim() : '';
  if (!title) return null;

  const horizon = VALID_HORIZONS.includes(rawTask.horizon) ? rawTask.horizon : 'day';
  const energy = VALID_ENERGIES.includes(rawTask.energy) ? rawTask.energy : null;
  const completed = Boolean(rawTask.completed);
  const createdAt = typeof rawTask.createdAt === 'string' && rawTask.createdAt ? rawTask.createdAt : fallbackNow;
  const updatedAt = typeof rawTask.updatedAt === 'string' && rawTask.updatedAt ? rawTask.updatedAt : createdAt;
  const completedAt = completed
    ? typeof rawTask.completedAt === 'string' && rawTask.completedAt
      ? rawTask.completedAt
      : updatedAt
    : null;
  const rolledToTomorrowDate = isLocalDateString(rawTask.rolledToTomorrowDate)
    ? rawTask.rolledToTomorrowDate
    : null;

  return {
    id: typeof rawTask.id === 'string' && rawTask.id.trim() ? rawTask.id.trim() : generateUUID(),
    title: title.slice(0, 280),
    horizon,
    completed,
    completedAt,
    energy,
    rolledToTomorrowDate,
    createdAt,
    updatedAt,
    deleted: Boolean(rawTask.deleted),
  };
}

/**
 * Safely normalizes a single library item, backfilling missing fields and sanitizing URLs.
 * @param {any} rawItem
 * @param {string} fallbackNow
 * @returns {object | null}
 */
function normalizeLibraryItem(rawItem, fallbackNow) {
  if (!rawItem || typeof rawItem !== 'object') return null;
  const type = VALID_LIBRARY_TYPES.includes(rawItem.type) ? rawItem.type : 'read';
  const title = typeof rawItem.title === 'string' ? rawItem.title.trim() : '';
  if (!title) return null;

  let url = '';
  let content = '';
  let imageSource = null;

  if (type === 'link' || type === 'video') {
    const checked = normalizeSafeUrl(rawItem.url || '');
    if (!checked.ok) return null;
    url = checked.url;
  } else if (type === 'image') {
    if (rawItem.deleted) {
      // Strip base64 payloads from soft-deleted image tombstones to protect localStorage quota
      content = '';
      if (rawItem.url) {
        const checked = normalizeSafeUrl(rawItem.url);
        url = checked.ok ? checked.url : '';
      }
      imageSource = rawItem.imageSource === 'upload' || rawItem.imageSource === 'url' ? rawItem.imageSource : null;
    } else if (isSafeImageDataUrl(rawItem.content)) {
      content = rawItem.content;
      imageSource = 'upload';
    } else if (rawItem.url) {
      const checked = normalizeSafeUrl(rawItem.url);
      if (!checked.ok) return null;
      url = checked.url;
      imageSource = 'url';
    } else {
      return null;
    }
  } else if (type === 'read') {
    content = typeof rawItem.content === 'string' ? rawItem.content.trim().slice(0, 6000) : '';
  }

  const badges = Array.isArray(rawItem.badges)
    ? Array.from(
        new Set(
          rawItem.badges
            .map((b) => String(b || '').trim().toLowerCase().slice(0, 28))
            .filter(Boolean)
        )
      ).slice(0, 8)
    : [];

  const energy = VALID_ENERGIES.includes(rawItem.energy) ? rawItem.energy : null;
  const createdAt = typeof rawItem.createdAt === 'string' && rawItem.createdAt ? rawItem.createdAt : fallbackNow;
  const updatedAt = typeof rawItem.updatedAt === 'string' && rawItem.updatedAt ? rawItem.updatedAt : createdAt;

  return {
    id: typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : generateUUID(),
    type,
    title: title.slice(0, 180),
    url,
    content,
    imageSource,
    badges,
    energy,
    createdAt,
    updatedAt,
    deleted: Boolean(rawItem.deleted),
  };
}

/**
 * Upgrade-safe migration and backfill function.
 * Runs on every load and import so future schema updates never crash or wipe user data.
 * @param {any} data
 * @returns {object}
 */
export function migrateData(data) {
  const base = createEmptyState();
  const fallbackNow = new Date().toISOString();
  const today = getLocalDateString();

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return base;
  }

  const rawSettings = data.settings && typeof data.settings === 'object' ? data.settings : {};
  const settings = {
    themeMode: VALID_THEMES.includes(rawSettings.themeMode) ? rawSettings.themeMode : base.settings.themeMode,
    activeHorizon: VALID_HORIZONS.includes(rawSettings.activeHorizon)
      ? rawSettings.activeHorizon
      : base.settings.activeHorizon,
    activePanel: VALID_PANELS.includes(rawSettings.activePanel)
      ? rawSettings.activePanel
      : base.settings.activePanel,
    energyFilter: VALID_ENERGY_FILTERS.includes(rawSettings.energyFilter)
      ? rawSettings.energyFilter
      : base.settings.energyFilter,
  };

  const rawStreak = data.streak && typeof data.streak === 'object' ? data.streak : {};
  const historySeed = Array.isArray(rawStreak.history) ? [...rawStreak.history] : [];
  if (isLocalDateString(rawStreak.lastCompletedDate) && !historySeed.includes(rawStreak.lastCompletedDate)) {
    historySeed.push(rawStreak.lastCompletedDate);
  }
  const streak = computeStreak(historySeed, today);

  const tasks = Array.isArray(data.tasks)
    ? data.tasks.map((t) => normalizeTask(t, fallbackNow)).filter(Boolean)
    : [];

  const library = Array.isArray(data.library)
    ? data.library
        .map((item) => normalizeLibraryItem(item, fallbackNow))
        .filter(Boolean)
        .map((item) => (item.deleted && item.type === 'image' ? { ...item, content: '' } : item))
    : [];

  // Daily rollover housekeeping using local calendar date:
  // If a Day task was pushed to "Tomorrow" and local date has reached or passed that date,
  // clear the Tomorrow badge so it is freshly active for Today.
  for (const task of tasks) {
    if (!task.deleted && task.horizon === 'day' && task.rolledToTomorrowDate && task.rolledToTomorrowDate <= today) {
      task.rolledToTomorrowDate = null;
      task.updatedAt = fallbackNow;
    }
  }

  const rawMeta = data.meta && typeof data.meta === 'object' ? data.meta : {};
  const meta = {
    initializedAt:
      typeof rawMeta.initializedAt === 'string' && rawMeta.initializedAt
        ? rawMeta.initializedAt
        : base.meta.initializedAt,
    lastOpenedDate: today,
  };

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    settings,
    streak,
    tasks,
    library,
    meta,
  };
}

/**
 * Loads app state from localStorage, migrating/backfilling as needed.
 * Seeds sample data ONLY when localStorage is completely empty for STORAGE_KEY.
 * @returns {{ state: object, seeded: boolean, warning: string | null }}
 */
export function loadState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      const seeded = createSeedData();
      const saveResult = saveState(seeded);
      return {
        state: seeded,
        seeded: true,
        warning: saveResult.ok ? null : saveResult.message,
      };
    }

    const parsed = JSON.parse(raw);
    const migrated = migrateData(parsed);
    // Persist migrated shape gently if schema or rollover changed (without queueing a cloud write on boot)
    saveState(migrated, { skipCloudQueue: true });
    return { state: migrated, seeded: false, warning: null };
  } catch (err) {
    console.warn('Kosmo storage recovery triggered:', err);
    const fallback = createEmptyState();
    return {
      state: fallback,
      seeded: false,
      warning: 'Stored data looked unreadable, so a clean session was loaded. You can import a JSON backup in Settings.',
    };
  }
}

/**
 * Persists the complete state object to localStorage first (instant offline-first write)
 * with QuotaExceededError protection, then queues a background cloud sync if signed in.
 * @param {object} state
 * @param {{ skipCloudQueue?: boolean }} [options]
 * @returns {{ ok: boolean, error?: string, message?: string }}
 */
export function saveState(state, options = {}) {
  try {
    const serialized = JSON.stringify(state);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    if (!options.skipCloudQueue) {
      queueCloudSync(state);
    }
    return { ok: true };
  } catch (err) {
    const isQuota =
      err &&
      (err.name === 'QuotaExceededError' ||
        err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        err.code === 22 ||
        err.code === 1014);

    if (isQuota) {
      return {
        ok: false,
        error: 'QUOTA_EXCEEDED',
        message: 'Browser storage is full. Try deleting older saved images or export a JSON backup in Settings.',
      };
    }
    return {
      ok: false,
      error: 'STORAGE_WRITE_FAILED',
      message: 'Could not save to local browser storage. Check private browsing or storage permissions.',
    };
  }
}

/**
 * Estimates current storage footprint of Kosmo's persisted data in bytes.
 * @returns {number}
 */
export function getStorageUsageBytes() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || '';
    return new Blob([raw]).size;
  } catch {
    return 0;
  }
}

/**
 * Serializes current state as a formatted JSON string for backup export.
 * @param {object} state
 * @returns {string}
 */
export function exportBackupJson(state) {
  const payload = {
    ...migrateData(state),
    exportedAt: new Date().toISOString(),
    app: 'kosmo-living-dashboard',
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Validates an imported JSON backup strictly BEFORE allowing overwrite.
 * @param {string} jsonText
 * @returns {{ ok: boolean, state?: object, error?: string }}
 */
export function validateAndMigrateBackup(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'File is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }

  if (typeof parsed.schemaVersion !== 'number' || parsed.schemaVersion < 1 || !Number.isInteger(parsed.schemaVersion)) {
    return { ok: false, error: 'Missing or invalid schemaVersion in backup file.' };
  }

  if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.library)) {
    return { ok: false, error: 'Backup must include valid "tasks" and "library" arrays.' };
  }

  if (parsed.settings !== undefined && (typeof parsed.settings !== 'object' || Array.isArray(parsed.settings))) {
    return { ok: false, error: 'Backup "settings" field is invalid.' };
  }

  if (parsed.streak !== undefined && (typeof parsed.streak !== 'object' || Array.isArray(parsed.streak))) {
    return { ok: false, error: 'Backup "streak" field is invalid.' };
  }

  // Verify no task or library entry is malformed (non-object)
  for (const t of parsed.tasks) {
    if (!t || typeof t !== 'object' || typeof t.title !== 'string') {
      return { ok: false, error: 'Backup contains a malformed task entry.' };
    }
  }
  for (const item of parsed.library) {
    if (!item || typeof item !== 'object' || typeof item.title !== 'string' || typeof item.type !== 'string') {
      return { ok: false, error: 'Backup contains a malformed library entry.' };
    }
    if (!VALID_LIBRARY_TYPES.includes(item.type)) {
      return { ok: false, error: `Unsupported library item type "${item.type}".` };
    }
  }

  const migrated = migrateData(parsed);
  return { ok: true, state: migrated };
}

/**
 * Conflict-safe merge engine for both Backup Import and Cloud Sync.
 * - Syncs tasks and library items non-destructively by UUID.
 * - Newest updatedAt timestamp wins; on exact tie, deleted: true tombstone wins so
 *   deleted items never resurrect from an offline cache.
 * - Unions streak history and runs the result through migrateData().
 * @param {object} currentState
 * @param {object} incomingState
 * @returns {object}
 */
export function mergeStates(currentState, incomingState) {
  const base = migrateData(currentState);
  const incoming = migrateData(incomingState);

  const pickWinner = (localItem, remoteItem) => {
    const localTime = Date.parse(localItem.updatedAt || localItem.createdAt || '') || 0;
    const remoteTime = Date.parse(remoteItem.updatedAt || remoteItem.createdAt || '') || 0;
    if (remoteTime > localTime) return remoteItem;
    if (localTime > remoteTime) return localItem;
    // Exact timestamp tie: prefer soft-delete tombstone so deletions never resurrect
    if (remoteItem.deleted && !localItem.deleted) return remoteItem;
    if (localItem.deleted && !remoteItem.deleted) return localItem;
    return localItem;
  };

  const mergeById = (baseList, incomingList) => {
    const map = new Map();
    for (const item of baseList) {
      map.set(item.id, item);
    }
    for (const item of incomingList) {
      if (map.has(item.id)) {
        map.set(item.id, pickWinner(map.get(item.id), item));
      } else {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  };

  const mergedTasks = mergeById(base.tasks, incoming.tasks);
  const mergedLibrary = mergeById(base.library, incoming.library);
  const mergedHistory = Array.from(
    new Set([...(base.streak?.history || []), ...(incoming.streak?.history || [])])
  );

  const combined = migrateData({
    ...base,
    tasks: mergedTasks,
    library: mergedLibrary,
    streak: {
      ...base.streak,
      history: mergedHistory,
    },
  });

  syncDailyStreak(combined);
  return combined;
}

/**
 * Compares two migrated states for data-content equivalence (tasks, library, streak history)
 * to avoid unnecessary cloud write loops.
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
function buildDataFingerprint(state) {
  const sortById = (arr) => [...(arr || [])].sort((x, y) => String(x.id).localeCompare(String(y.id)));
  return JSON.stringify({
    schemaVersion: state?.schemaVersion || CURRENT_SCHEMA_VERSION,
    tasks: sortById(state?.tasks),
    library: sortById(state?.library),
    streakHistory: [...(state?.streak?.history || [])].sort(),
  });
}

/* ==========================================================================
   OFFLINE-FIRST CLOUD SYNC ENGINE (FIREBASE AUTH + FIRESTORE)
   ========================================================================== */

const CLIENT_INSTANCE_ID = generateUUID();

let syncCallbacks = {
  onStateChange: null,
  onStatusChange: null,
  onNotice: null,
};

let firebaseModules = null;
let firebaseInitPromise = null;
let firebaseApp = null;
let firebaseAuth = null;
let firebaseDb = null;
let currentUser = null;
let unsubscribeSnapshot = null;
let syncDebounceTimer = null;
let syncInFlight = false;
let lastWriteToken = null;
let latestQueuedState = null;

function readSyncMeta() {
  try {
    const raw = window.localStorage.getItem(SYNC_META_KEY);
    if (!raw) return { pendingSync: false, lastSyncedAt: null };
    const parsed = JSON.parse(raw);
    return {
      pendingSync: Boolean(parsed.pendingSync),
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return { pendingSync: false, lastSyncedAt: null };
  }
}

function writeSyncMeta(patch) {
  const next = { ...readSyncMeta(), ...patch };
  try {
    window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(next));
  } catch {
    // Ignore meta write errors if storage is tight
  }
  return next;
}

let syncStatusState = {
  status: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'local',
  label: typeof navigator !== 'undefined' && navigator.onLine === false ? 'Offline (Saved Locally)' : 'Local Only',
  user: null,
  configured: isFirebaseConfigured(),
  pendingSync: readSyncMeta().pendingSync,
  lastSyncedAt: readSyncMeta().lastSyncedAt,
};

const SYNC_STATUS_LABELS = {
  synced: 'Synced',
  syncing: 'Syncing...',
  offline: 'Offline (Saved Locally)',
  local: 'Local Only',
  error: 'Sync Paused (Saved Locally)',
};

function emitSyncStatus(statusOverride) {
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  const meta = readSyncMeta();
  let nextStatus = statusOverride;

  if (!nextStatus) {
    if (!isOnline) {
      nextStatus = 'offline';
    } else if (!currentUser) {
      nextStatus = 'local';
    } else if (syncInFlight || meta.pendingSync) {
      nextStatus = 'syncing';
    } else {
      nextStatus = 'synced';
    }
  }

  syncStatusState = {
    status: nextStatus,
    label: SYNC_STATUS_LABELS[nextStatus] || SYNC_STATUS_LABELS.local,
    user: currentUser
      ? {
          uid: currentUser.uid,
          email: currentUser.email || '',
          displayName: currentUser.displayName || '',
        }
      : null,
    configured: isFirebaseConfigured(),
    pendingSync: meta.pendingSync,
    lastSyncedAt: meta.lastSyncedAt,
  };

  if (typeof syncCallbacks.onStatusChange === 'function') {
    syncCallbacks.onStatusChange({ ...syncStatusState });
  }
}

export function getSyncInfo() {
  return { ...syncStatusState };
}

function readLocalStateRaw() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? migrateData(JSON.parse(raw)) : createEmptyState();
  } catch {
    return createEmptyState();
  }
}

async function ensureFirebaseInitialized() {
  if (!isFirebaseConfigured()) {
    return null;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }
  if (firebaseApp && firebaseAuth && firebaseDb) {
    return { app: firebaseApp, auth: firebaseAuth, db: firebaseDb, mods: firebaseModules };
  }
  if (firebaseInitPromise) {
    return firebaseInitPromise;
  }

  firebaseInitPromise = (async () => {
    try {
      const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
      const [appMod, authMod, fsMod] = await Promise.all([
        import(`${base}/firebase-app.js`),
        import(`${base}/firebase-auth.js`),
        import(`${base}/firebase-firestore.js`),
      ]);

      firebaseModules = { appMod, authMod, fsMod };
      firebaseApp = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
      firebaseAuth = authMod.getAuth(firebaseApp);
      firebaseDb = fsMod.getFirestore(firebaseApp);

      authMod.onAuthStateChanged(firebaseAuth, (user) => {
        handleAuthStateChange(user);
      });

      return { app: firebaseApp, auth: firebaseAuth, db: firebaseDb, mods: firebaseModules };
    } catch (err) {
      firebaseInitPromise = null;
      console.warn('Firebase SDK could not be loaded (continuing in local mode):', err);
      emitSyncStatus(navigator.onLine === false ? 'offline' : 'error');
      return null;
    }
  })();

  return firebaseInitPromise;
}

function getUserDocRef(uid) {
  const { fsMod } = firebaseModules;
  return fsMod.doc(firebaseDb, 'users', uid, 'kosmo', 'dashboard');
}

async function pushStateToCloud(stateToPush) {
  if (!currentUser || !firebaseDb || !firebaseModules) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    writeSyncMeta({ pendingSync: true });
    emitSyncStatus('offline');
    return false;
  }

  const migrated = migrateData(stateToPush);
  const writeToken = `${CLIENT_INSTANCE_ID}:${Date.now()}`;
  const payload = {
    schemaVersion: migrated.schemaVersion,
    settings: migrated.settings,
    streak: migrated.streak,
    tasks: migrated.tasks,
    library: migrated.library,
    meta: {
      ...migrated.meta,
      syncedAt: new Date().toISOString(),
      clientWriteId: writeToken,
    },
  };

  const payloadBytes = new Blob([JSON.stringify(payload)]).size;
  if (payloadBytes > MAX_FIRESTORE_DOC_BYTES) {
    emitSyncStatus('error');
    if (typeof syncCallbacks.onNotice === 'function') {
      syncCallbacks.onNotice(
        'Cloud sync skipped: dataset exceeds Firestore 1 MB document limit. Remove older uploaded images or export a backup.',
        'error'
      );
    }
    return false;
  }

  syncInFlight = true;
  emitSyncStatus('syncing');

  try {
    lastWriteToken = writeToken;
    const { fsMod } = firebaseModules;
    await fsMod.setDoc(getUserDocRef(currentUser.uid), payload);
    syncInFlight = false;
    writeSyncMeta({ pendingSync: false, lastSyncedAt: payload.meta.syncedAt });
    emitSyncStatus('synced');
    return true;
  } catch (err) {
    syncInFlight = false;
    writeSyncMeta({ pendingSync: true });
    const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    emitSyncStatus(offlineNow ? 'offline' : 'error');
    console.warn('Cloud push deferred (saved locally):', err);
    return false;
  }
}

export function queueCloudSync(stateSnapshot) {
  latestQueuedState = stateSnapshot;
  if (!currentUser) {
    emitSyncStatus();
    return;
  }

  writeSyncMeta({ pendingSync: true });

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitSyncStatus('offline');
    return;
  }

  emitSyncStatus('syncing');
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    const target = latestQueuedState || readLocalStateRaw();
    pushStateToCloud(target);
  }, SYNC_DEBOUNCE_MS);
}

export async function flushPendingSync() {
  if (!currentUser) {
    emitSyncStatus();
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitSyncStatus('offline');
    return false;
  }
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  const latestLocal = latestQueuedState || readLocalStateRaw();
  return pushStateToCloud(latestLocal);
}

function detachSnapshotListener() {
  if (typeof unsubscribeSnapshot === 'function') {
    unsubscribeSnapshot();
    unsubscribeSnapshot = null;
  }
}

async function handleAuthStateChange(user) {
  detachSnapshotListener();
  currentUser = user || null;

  if (!currentUser) {
    emitSyncStatus();
    return;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitSyncStatus('offline');
    return;
  }

  // First sign-in / session resume: non-destructive merge of local + cloud state
  syncInFlight = true;
  emitSyncStatus('syncing');

  try {
    const { fsMod } = firebaseModules;
    const docRef = getUserDocRef(currentUser.uid);
    const localState = readLocalStateRaw();
    const snap = await fsMod.getDoc(docRef);

    let finalState = localState;
    let shouldPushCloud = true;

    if (snap.exists()) {
      const cloudMigrated = migrateData(snap.data());
      finalState = mergeStates(localState, cloudMigrated);

      const localChanged = buildDataFingerprint(finalState) !== buildDataFingerprint(localState);
      const cloudNeedsUpdate =
        buildDataFingerprint(finalState) !== buildDataFingerprint(cloudMigrated) || readSyncMeta().pendingSync;
      shouldPushCloud = cloudNeedsUpdate;

      if (localChanged) {
        saveState(finalState, { skipCloudQueue: true });
        if (typeof syncCallbacks.onStateChange === 'function') {
          syncCallbacks.onStateChange(finalState);
        }
      }
    }

    syncInFlight = false;

    if (shouldPushCloud) {
      await pushStateToCloud(finalState);
    } else {
      writeSyncMeta({ pendingSync: false, lastSyncedAt: new Date().toISOString() });
      emitSyncStatus('synced');
    }

    // Attach real-time listener for incoming edits from other devices (Android <-> Windows)
    unsubscribeSnapshot = fsMod.onSnapshot(
      docRef,
      (liveSnap) => {
        if (!liveSnap.exists()) return;
        if (liveSnap.metadata && liveSnap.metadata.hasPendingWrites) return;

        const rawRemote = liveSnap.data();
        if (rawRemote?.meta?.clientWriteId && rawRemote.meta.clientWriteId === lastWriteToken) {
          return;
        }

        const remoteMigrated = migrateData(rawRemote);
        const currentLocal = readLocalStateRaw();
        const merged = mergeStates(currentLocal, remoteMigrated);

        if (buildDataFingerprint(merged) !== buildDataFingerprint(currentLocal)) {
          saveState(merged, { skipCloudQueue: true });
          if (typeof syncCallbacks.onStateChange === 'function') {
            syncCallbacks.onStateChange(merged);
          }
        }

        // If local had newer offline edits that won the merge, push merged state back up
        if (buildDataFingerprint(merged) !== buildDataFingerprint(remoteMigrated)) {
          queueCloudSync(merged);
        } else {
          writeSyncMeta({ pendingSync: false, lastSyncedAt: new Date().toISOString() });
          emitSyncStatus('synced');
        }
      },
      (err) => {
        console.warn('Firestore snapshot listener paused:', err);
        emitSyncStatus(navigator.onLine === false ? 'offline' : 'error');
      }
    );
  } catch (err) {
    syncInFlight = false;
    console.warn('Initial cloud sync merge failed (local data preserved):', err);
    emitSyncStatus(navigator.onLine === false ? 'offline' : 'error');
  }
}

export async function signInWithGoogle() {
  if (!isFirebaseConfigured()) {
    return {
      ok: false,
      error: 'Cloud sync is not configured yet. Add your Firebase Web config to config.js (see README.md).',
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      error: 'You are currently offline. Connect to the internet to sign in with Google.',
    };
  }

  emitSyncStatus('syncing');
  const fb = await ensureFirebaseInitialized();
  if (!fb) {
    return { ok: false, error: 'Could not initialize Firebase Auth. Check your config.js values.' };
  }

  const { authMod } = fb.mods;
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    await authMod.signInWithPopup(fb.auth, provider);
    return { ok: true };
  } catch (err) {
    if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
      try {
        await authMod.signInWithRedirect(fb.auth, provider);
        return { ok: true };
      } catch (redirectErr) {
        emitSyncStatus('error');
        return { ok: false, error: redirectErr?.message || 'Google Sign-In redirect failed.' };
      }
    }
    emitSyncStatus();
    if (err && err.code === 'auth/popup-closed-by-user') {
      return { ok: false, error: 'Sign-in cancelled.' };
    }
    return { ok: false, error: err?.message || 'Google Sign-In failed.' };
  }
}

export async function signOutCloud() {
  detachSnapshotListener();
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (firebaseAuth && firebaseModules) {
    try {
      await firebaseModules.authMod.signOut(firebaseAuth);
    } catch (err) {
      console.warn('Sign out warning:', err);
    }
  }
  currentUser = null;
  writeSyncMeta({ pendingSync: false });
  emitSyncStatus();
  return { ok: true };
}

/**
 * Initializes offline/online queue listeners, cross-tab storage sync, and
 * lazy Firebase Auth/Firestore sync when ./config.js is configured.
 * @param {{ onStateChange?: Function, onStatusChange?: Function, onNotice?: Function }} handlers
 */
export function initCloudSync(handlers = {}) {
  syncCallbacks = {
    onStateChange: handlers.onStateChange || null,
    onStatusChange: handlers.onStatusChange || null,
    onNotice: handlers.onNotice || null,
  };

  window.addEventListener('offline', () => {
    emitSyncStatus('offline');
  });

  window.addEventListener('online', async () => {
    if (isFirebaseConfigured() && !firebaseApp) {
      await ensureFirebaseInitialized();
    }
    if (currentUser && readSyncMeta().pendingSync) {
      await flushPendingSync();
    } else {
      emitSyncStatus();
    }
  });

  // Live cross-tab localStorage synchronization on the same browser
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      const incoming = migrateData(JSON.parse(event.newValue));
      if (typeof syncCallbacks.onStateChange === 'function') {
        syncCallbacks.onStateChange(incoming);
      }
    } catch {
      // Ignore malformed external writes
    }
  });

  emitSyncStatus();

  if (isFirebaseConfigured() && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    ensureFirebaseInitialized();
  }
}

/**
 * Updates streak state when a Day task is completed, toggled, deleted, or archived.
 * Preserves streak credit for any local YYYY-MM-DD date with at least one completed
 * Day task, including archived (deleted: true) completed tasks.
 * @param {object} state
 * @returns {object} updated streak object
 */
export function syncDailyStreak(state) {
  const today = getLocalDateString();
  const historySet = new Set(
    (Array.isArray(state.streak?.history) ? state.streak.history : []).filter((d) => isLocalDateString(d))
  );

  let hasCompletedDayTaskToday = false;
  for (const task of state.tasks) {
    if (task.horizon !== 'day' || !task.completed || !task.completedAt) continue;
    const completedDate = getLocalDateString(new Date(task.completedAt));
    if (isLocalDateString(completedDate)) {
      historySet.add(completedDate);
      if (completedDate === today) {
        hasCompletedDayTaskToday = true;
      }
    }
  }

  if (hasCompletedDayTaskToday) {
    historySet.add(today);
  } else {
    historySet.delete(today);
  }

  state.streak = computeStreak(Array.from(historySet), today);
  return state.streak;
}
