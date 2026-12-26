/**
 * app.js — Modular UI controller for Kosmo Living Dashboard.
 * Uses strictly safe DOM creation (textContent / createElement — zero innerHTML)
 * to prevent XSS and delegates all persistence to storage.js.
 */

import {
  addDaysToLocalDate,
  exportBackupJson,
  flushPendingSync,
  generateUUID,
  getLocalDateString,
  getStorageUsageBytes,
  getSyncInfo,
  initCloudSync,
  loadState,
  mergeStates,
  migrateData,
  normalizeSafeUrl,
  saveState,
  signInWithGoogle,
  signOutCloud,
  syncDailyStreak,
  validateAndMigrateBackup,
} from './storage.js';

const THEME_META = {
  auto: { label: 'Auto' },
  morning: { label: 'Morning Glow', color: '#d95d24' },
  day: { label: 'Crisp Day', color: '#0284c7' },
  sunset: { label: 'Sunset Amber', color: '#4a2337' },
  night: { label: 'Night Slate', color: '#0b1120' },
};

const HORIZON_SUBTITLES = {
  day: 'Focus for today',
  week: 'Momentum this week',
  month: 'Milestones this month',
  year: 'North stars this year',
};

const HORIZON_LABELS = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  year: 'Year',
};

const ENERGY_LABELS = {
  'deep-focus': 'Deep Focus',
  'low-energy': 'Low Energy',
  casual: 'Casual',
};

const LIBRARY_TYPE_LABELS = {
  link: 'Link',
  image: 'Image',
  read: 'Read-About',
  video: 'Video',
};

const MAX_COMPRESSED_IMAGE_BYTES = 150 * 1024; // 150 KB
const MAX_IMAGE_WIDTH = 600;
const IMAGE_QUALITY = 0.7;
const RING_CIRCUMFERENCE = 2 * Math.PI * 18;
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

// Runtime UI state (transient, not persisted)
let state = null;
let lastKnownDate = getLocalDateString();
let openRolloverTaskId = null;
let editingTaskId = null;
let editingLibraryId = null;
let pendingImportState = null;
let composerType = 'link';
let pendingCompressedImage = null; // { dataUrl, bytes, mime }
let librarySearchQuery = '';
let libraryTypeFilter = 'all';
let libraryBadgeFilter = null;
let rediscoverItemId = null;
let expandedReadIds = new Set();
let loadedVideoIds = new Set();
let swRegistration = null;
let lastUpdateCheckAt = 0;
let waitingWorker = null;
let refreshingForUpdate = false;

// Cached DOM references
const dom = {};

function cacheDom() {
  dom.metaThemeColor = document.getElementById('meta-theme-color');
  dom.updateBanner = document.getElementById('update-banner');
  dom.updateApplyBtn = document.getElementById('update-apply-btn');
  dom.updateDismissBtn = document.getElementById('update-dismiss-btn');

  dom.greetingText = document.getElementById('greeting-text');
  dom.dateText = document.getElementById('date-text');
  dom.headerSyncStatus = document.getElementById('header-sync-status');
  dom.headerSyncLabel = document.getElementById('header-sync-label');
  dom.dayProgressText = document.getElementById('day-progress-text');
  dom.dayProgressBar = document.getElementById('day-progress-bar');
  dom.dayProgressFill = document.getElementById('day-progress-fill');
  dom.streakBadge = document.getElementById('streak-badge');
  dom.streakCount = document.getElementById('streak-count');

  dom.themeCurrentLabel = document.getElementById('theme-current-label');
  dom.drawerThemeGrid = document.getElementById('drawer-theme-grid');

  dom.moodPills = document.getElementById('mood-pills');
  dom.dashboardGrid = document.getElementById('dashboard-grid');

  dom.tasksPanel = document.getElementById('tasks-panel');
  dom.horizonSubtitle = document.getElementById('horizon-subtitle');
  dom.horizonProgressFraction = document.getElementById('horizon-progress-fraction');
  dom.horizonProgressPct = document.getElementById('horizon-progress-pct');
  dom.progressRingFill = document.getElementById('progress-ring-fill');
  dom.progressRingCheck = document.getElementById('progress-ring-check');
  dom.dayCelebrationBanner = document.getElementById('day-celebration-banner');
  dom.horizonTabs = document.getElementById('horizon-tabs');
  dom.horizonSlider = document.getElementById('horizon-slider');
  dom.taskForm = document.getElementById('task-form');
  dom.taskInput = document.getElementById('task-input');
  dom.taskHorizonSelect = document.getElementById('task-horizon-select');
  dom.taskEnergySelect = document.getElementById('task-energy-select');
  dom.taskList = document.getElementById('task-list');

  dom.libraryTotalBadge = document.getElementById('library-total-badge');
  dom.toggleComposerBtn = document.getElementById('toggle-composer-btn');
  dom.cancelComposerBtn = document.getElementById('cancel-composer-btn');
  dom.libraryComposer = document.getElementById('library-composer');
  dom.libTitleInput = document.getElementById('lib-title-input');
  dom.libUrlField = document.getElementById('lib-url-field');
  dom.libUrlLabel = document.getElementById('lib-url-label');
  dom.libUrlInput = document.getElementById('lib-url-input');
  dom.libUrlHint = document.getElementById('lib-url-hint');
  dom.libImageField = document.getElementById('lib-image-field');
  dom.libImageUrlInput = document.getElementById('lib-image-url-input');
  dom.libImageFileInput = document.getElementById('lib-image-file-input');
  dom.libImageStatus = document.getElementById('lib-image-status');
  dom.libImageClearBtn = document.getElementById('lib-image-clear-btn');
  dom.libImagePreviewWrap = document.getElementById('lib-image-preview-wrap');
  dom.libImagePreview = document.getElementById('lib-image-preview');
  dom.libReadField = document.getElementById('lib-read-field');
  dom.libReadInput = document.getElementById('lib-read-input');
  dom.libBadgesInput = document.getElementById('lib-badges-input');
  dom.libEnergySelect = document.getElementById('lib-energy-select');

  dom.rediscoverCard = document.getElementById('rediscover-card');
  dom.rediscoverBody = document.getElementById('rediscover-body');
  dom.shuffleBtn = document.getElementById('shuffle-btn');

  dom.librarySearch = document.getElementById('library-search');
  dom.libraryTypeFilters = document.getElementById('library-type-filters');
  dom.libraryBadgeFilters = document.getElementById('library-badge-filters');
  dom.libraryList = document.getElementById('library-list');

  dom.settingsBtn = document.getElementById('settings-btn');
  dom.mobileSettingsBtn = document.getElementById('mobile-settings-btn');
  dom.closeSettingsBtn = document.getElementById('close-settings-btn');
  dom.drawerBackdrop = document.getElementById('drawer-backdrop');
  dom.settingsDrawer = document.getElementById('settings-drawer');
  dom.drawerSyncStatus = document.getElementById('drawer-sync-status');
  dom.drawerSyncLabel = document.getElementById('drawer-sync-label');
  dom.syncAccountText = document.getElementById('sync-account-text');
  dom.googleSigninBtn = document.getElementById('google-signin-btn');
  dom.syncSignedInActions = document.getElementById('sync-signed-in-actions');
  dom.syncNowBtn = document.getElementById('sync-now-btn');
  dom.googleSignoutBtn = document.getElementById('google-signout-btn');

  dom.exportBackupBtn = document.getElementById('export-backup-btn');
  dom.importBackupInput = document.getElementById('import-backup-input');
  dom.storageUsageText = document.getElementById('storage-usage-text');
  dom.clearCompletedBtn = document.getElementById('clear-completed-btn');

  dom.importBackdrop = document.getElementById('import-backdrop');
  dom.importModal = document.getElementById('import-modal');
  dom.importCloseBtn = document.getElementById('import-close-btn');
  dom.importSummary = document.getElementById('import-summary');
  dom.importCancelBtn = document.getElementById('import-cancel-btn');
  dom.importReplaceBtn = document.getElementById('import-replace-btn');
  dom.importMergeBtn = document.getElementById('import-merge-btn');

  dom.lightbox = document.getElementById('lightbox');
  dom.lightboxClose = document.getElementById('lightbox-close');
  dom.lightboxImg = document.getElementById('lightbox-img');
  dom.lightboxCaption = document.getElementById('lightbox-caption');

  dom.toastContainer = document.getElementById('toast-container');
}

/* ==========================================================================
   SAFE DOM & TOAST HELPERS
   ========================================================================== */

function clearChildren(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function createCheckSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '3.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '20 6 9 17 4 12');
  svg.appendChild(poly);
  return svg;
}

function createEditSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path1 = document.createElementNS(ns, 'path');
  path1.setAttribute('d', 'M12 20h9');
  const path2 = document.createElementNS(ns, 'path');
  path2.setAttribute('d', 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z');
  svg.appendChild(path1);
  svg.appendChild(path2);
  return svg;
}

function populateSelectOptions(selectEl, entries, selectedValue) {
  for (const [value, label] of entries) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    if (value === selectedValue) opt.selected = true;
    selectEl.appendChild(opt);
  }
}

function showToast(message, options = {}) {
  const { variant = 'info', duration = 3600, undoLabel = null, onUndo = null } = options;
  const toast = createEl('div', `toast ${variant === 'error' ? 'is-error' : variant === 'success' ? 'is-success' : ''}`);
  toast.setAttribute('role', variant === 'error' ? 'alert' : 'status');

  const msgSpan = createEl('span', '', message);
  toast.appendChild(msgSpan);

  let timerId = null;
  const dismiss = () => {
    if (timerId) clearTimeout(timerId);
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  };

  if (undoLabel && typeof onUndo === 'function') {
    const undoBtn = createEl('button', 'toast-undo-btn', undoLabel);
    undoBtn.type = 'button';
    undoBtn.addEventListener('click', () => {
      onUndo();
      dismiss();
    });
    toast.appendChild(undoBtn);
  }

  dom.toastContainer.appendChild(toast);
  timerId = setTimeout(dismiss, duration);
}

/**
 * Persists state through storage.js and surfaces any QuotaExceededError via toast.
 * @returns {boolean}
 */
function persistState() {
  const result = saveState(state);
  updateStorageUsageReadout();
  if (!result.ok) {
    showToast(result.message || 'Unable to save changes to browser storage.', {
      variant: 'error',
      duration: 6000,
    });
    return false;
  }
  return true;
}

/* ==========================================================================
   AMBIENT HEADER, CLOCK & TOKENIZED ADAPTIVE THEME
   ========================================================================== */

function getClockThemeForHour(hour) {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 17) return 'day';
  if (hour >= 17 && hour < 21) return 'sunset';
  return 'night';
}

function getGreetingForHour(hour) {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 21) return 'Good evening';
  return 'Good night';
}

function applyTheme() {
  const now = new Date();
  const mode = state.settings.themeMode || 'auto';
  const resolved = mode === 'auto' ? getClockThemeForHour(now.getHours()) : mode;

  document.documentElement.setAttribute('data-theme', resolved);
  if (dom.metaThemeColor && THEME_META[resolved]) {
    dom.metaThemeColor.setAttribute('content', THEME_META[resolved].color);
  }

  if (dom.themeCurrentLabel) {
    dom.themeCurrentLabel.textContent =
      mode === 'auto' ? `Auto (${THEME_META[resolved].label})` : THEME_META[mode].label;
  }

  const allChoiceBtns = document.querySelectorAll('[data-theme-choice]');
  allChoiceBtns.forEach((btn) => {
    const isSelected = btn.getAttribute('data-theme-choice') === mode;
    btn.classList.toggle('is-selected', isSelected);
    btn.setAttribute('aria-checked', String(isSelected));
  });
}

function updateAmbientHeader() {
  const now = new Date();
  const todayStr = getLocalDateString(now);

  // Midnight local-calendar boundary check
  if (todayStr !== lastKnownDate) {
    lastKnownDate = todayStr;
    state = migrateData(state);
    persistState();
    renderTasks();
  }

  dom.greetingText.textContent = getGreetingForHour(now.getHours());

  const dateFormatted = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(now);
  dom.dateText.textContent = dateFormatted;

  const minutesElapsed = now.getHours() * 60 + now.getMinutes();
  const pct = Math.min(100, Math.max(0, Math.round((minutesElapsed / 1440) * 100)));
  const timeFormatted = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(now);

  dom.dayProgressFill.style.width = `${pct}%`;
  dom.dayProgressBar.setAttribute('aria-valuenow', String(pct));
  dom.dayProgressText.textContent = `${pct}% • ${timeFormatted}`;

  if (state.settings.themeMode === 'auto') {
    applyTheme();
  }

  renderStreakBadge();
}

function renderStreakBadge() {
  const count = state.streak?.count || 0;
  const today = getLocalDateString();
  const litToday = state.streak?.lastCompletedDate === today;

  dom.streakCount.textContent = String(count);
  const labelEl = dom.streakBadge.querySelector('.streak-label');
  if (labelEl) {
    labelEl.textContent = count === 1 ? 'day streak' : 'day streak';
  }
  dom.streakBadge.classList.toggle('is-lit', litToday && count > 0);
}

/* ==========================================================================
   ENERGY / MOOD FILTER & PANEL SWITCHING
   ========================================================================== */

function getMoodStateForEnergy(itemEnergy) {
  const activeMood = state.settings.energyFilter || 'all';
  if (activeMood === 'all') return null;
  return itemEnergy === activeMood ? 'match' : 'dim';
}

function renderMoodPills() {
  const activeMood = state.settings.energyFilter || 'all';
  const buttons = dom.moodPills.querySelectorAll('[data-mood]');
  buttons.forEach((btn) => {
    const active = btn.getAttribute('data-mood') === activeMood;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function setActivePanel(panelName, shouldPersist = true) {
  const validPanel = panelName === 'library' ? 'library' : 'tasks';
  state.settings.activePanel = validPanel;
  dom.dashboardGrid.setAttribute('data-active-panel', validPanel);

  document.querySelectorAll('[data-panel-target]').forEach((btn) => {
    const active = btn.getAttribute('data-panel-target') === validPanel;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  if (shouldPersist) {
    persistState();
  }

  if (validPanel === 'tasks') {
    requestAnimationFrame(positionHorizonSlider);
  }
}

/* ==========================================================================
   TASK ENGINE (TIME HORIZONS + ROLLOVER + CELEBRATION)
   ========================================================================== */

function getActiveTasksByHorizon(horizon) {
  return state.tasks.filter((t) => !t.deleted && t.horizon === horizon);
}

function positionHorizonSlider() {
  const activeTab = dom.horizonTabs.querySelector(`.horizon-tab[data-horizon="${state.settings.activeHorizon}"]`);
  if (!activeTab) return;
  dom.horizonSlider.style.width = `${activeTab.offsetWidth}px`;
  dom.horizonSlider.style.transform = `translateX(${activeTab.offsetLeft}px)`;
}

function updateHorizonTabsUI() {
  const activeHorizon = state.settings.activeHorizon || 'day';

  dom.horizonSubtitle.textContent = HORIZON_SUBTITLES[activeHorizon] || HORIZON_SUBTITLES.day;
  dom.taskInput.placeholder = `Add a task for ${HORIZON_LABELS[activeHorizon] || 'Day'}…`;
  dom.taskHorizonSelect.value = activeHorizon;
  dom.taskList.setAttribute('aria-labelledby', `tab-${activeHorizon}`);

  dom.horizonTabs.querySelectorAll('.horizon-tab').forEach((tab) => {
    const h = tab.getAttribute('data-horizon');
    const isActive = h === activeHorizon;
    tab.classList.toggle('is-active', isActive);
    tab.setAttribute('aria-selected', String(isActive));

    const openCount = getActiveTasksByHorizon(h).filter((t) => !t.completed).length;
    const countEl = tab.querySelector(`[data-count-for="${h}"]`);
    if (countEl) countEl.textContent = String(openCount);
  });

  positionHorizonSlider();
}

function updateProgressRing() {
  const horizon = state.settings.activeHorizon || 'day';
  const items = getActiveTasksByHorizon(horizon);
  const total = items.length;
  const done = items.filter((t) => t.completed).length;
  const ratio = total > 0 ? done / total : 0;
  const pct = Math.round(ratio * 100);

  dom.horizonProgressFraction.textContent = `${done} / ${total}`;
  dom.horizonProgressPct.textContent = `${pct}% done`;

  const offset = RING_CIRCUMFERENCE * (1 - ratio);
  dom.progressRingFill.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  dom.progressRingFill.style.strokeDashoffset = String(offset);

  const isAllComplete = total > 0 && done === total;
  dom.progressRingFill.classList.toggle('is-complete', isAllComplete);
  dom.progressRingCheck.hidden = !isAllComplete;

  // Celebratory Day completion banner
  const dayTasks = getActiveTasksByHorizon('day');
  const allDayComplete = dayTasks.length > 0 && dayTasks.every((t) => t.completed);
  dom.dayCelebrationBanner.hidden = !(horizon === 'day' && allDayComplete);
}

function triggerDayCelebrationPulse() {
  dom.tasksPanel.classList.remove('day-celebrate');
  void dom.tasksPanel.offsetWidth;
  dom.tasksPanel.classList.add('day-celebrate');
}

function renderTasks() {
  updateHorizonTabsUI();
  updateProgressRing();

  const horizon = state.settings.activeHorizon || 'day';
  const items = getActiveTasksByHorizon(horizon);

  // Keep unfinished tasks first, completed gently beneath
  const ordered = [...items].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  clearChildren(dom.taskList);

  if (ordered.length === 0) {
    const empty = createEl('div', 'empty-state');
    empty.appendChild(createEl('p', 'empty-state-title', `No ${HORIZON_LABELS[horizon]} tasks yet`));
    empty.appendChild(
      createEl('p', 'empty-state-copy', 'Use the quick-add bar above to capture your next step.')
    );
    dom.taskList.appendChild(empty);
    return;
  }

  const today = getLocalDateString();

  for (const task of ordered) {
    const row = createEl('article', `task-item${task.completed ? ' is-completed' : ''}`);
    row.dataset.taskId = task.id;

    const moodState = getMoodStateForEnergy(task.energy);
    if (moodState) row.setAttribute('data-mood-state', moodState);

    if (editingTaskId === task.id) {
      row.appendChild(buildTaskInlineEditor(task));
      dom.taskList.appendChild(row);
      continue;
    }

    const mainRow = createEl('div', 'task-item-main');

    // Checkbox button
    const checkBtn = createEl('button', `task-check-btn${task.completed ? ' is-checked' : ''}`);
    checkBtn.type = 'button';
    checkBtn.setAttribute('role', 'checkbox');
    checkBtn.setAttribute('aria-checked', String(task.completed));
    checkBtn.setAttribute('aria-label', `${task.completed ? 'Mark incomplete' : 'Complete'}: ${task.title}`);
    if (task.completed) {
      checkBtn.appendChild(createCheckSvg());
    }
    checkBtn.addEventListener('click', () => handleToggleTask(task.id));

    // Content column
    const content = createEl('div', 'task-content');
    content.appendChild(createEl('p', 'task-title', task.title));

    const hasTomorrowBadge =
      task.horizon === 'day' && !task.completed && task.rolledToTomorrowDate && task.rolledToTomorrowDate > today;

    if (task.energy || hasTomorrowBadge) {
      const metaRow = createEl('div', 'task-meta-row');
      if (hasTomorrowBadge) {
        metaRow.appendChild(createEl('span', 'tomorrow-badge', '→ Tomorrow'));
      }
      if (task.energy && ENERGY_LABELS[task.energy]) {
        metaRow.appendChild(createEl('span', `energy-chip energy-chip-${task.energy}`, ENERGY_LABELS[task.energy]));
      }
      content.appendChild(metaRow);
    }

    // Actions column
    const actions = createEl('div', 'task-actions');

    const editBtn = createEl('button', 'task-action-btn');
    editBtn.type = 'button';
    editBtn.title = 'Edit task';
    editBtn.setAttribute('aria-label', `Edit ${task.title}`);
    editBtn.appendChild(createEditSvg());
    editBtn.addEventListener('click', () => {
      editingTaskId = task.id;
      openRolloverTaskId = null;
      renderTasks();
      const input = dom.taskList.querySelector('.inline-edit-title');
      if (input) input.focus();
    });
    actions.appendChild(editBtn);

    if (task.horizon === 'day' && !task.completed) {
      const rolloverBtn = createEl('button', 'task-action-btn', '↻');
      rolloverBtn.type = 'button';
      rolloverBtn.title = 'Rollover to Tomorrow or Week';
      rolloverBtn.setAttribute('aria-label', `Rollover options for ${task.title}`);
      rolloverBtn.setAttribute('aria-expanded', String(openRolloverTaskId === task.id));
      rolloverBtn.addEventListener('click', () => {
        openRolloverTaskId = openRolloverTaskId === task.id ? null : task.id;
        renderTasks();
      });
      actions.appendChild(rolloverBtn);
    }

    const deleteBtn = createEl('button', 'task-action-btn is-danger', '×');
    deleteBtn.type = 'button';
    deleteBtn.title = 'Delete task';
    deleteBtn.setAttribute('aria-label', `Delete ${task.title}`);
    deleteBtn.addEventListener('click', () => handleDeleteTask(task.id));
    actions.appendChild(deleteBtn);

    mainRow.appendChild(checkBtn);
    mainRow.appendChild(content);
    mainRow.appendChild(actions);
    row.appendChild(mainRow);

    // One-tap inline rollover choices for unfinished Day tasks
    if (task.horizon === 'day' && !task.completed && openRolloverTaskId === task.id) {
      const rolloverBar = createEl('div', 'rollover-bar');
      rolloverBar.appendChild(createEl('span', 'rollover-bar-label', 'Rollover task:'));

      const barActions = createEl('div', 'rollover-bar-actions');

      if (hasTomorrowBadge) {
        const backBtn = createEl('button', 'ghost-btn btn-xs', 'Back to Today');
        backBtn.type = 'button';
        backBtn.addEventListener('click', () => handleRolloverTask(task.id, 'today'));
        barActions.appendChild(backBtn);
      } else {
        const tomorrowBtn = createEl('button', 'secondary-btn btn-xs', 'Push to Tomorrow');
        tomorrowBtn.type = 'button';
        tomorrowBtn.addEventListener('click', () => handleRolloverTask(task.id, 'tomorrow'));
        barActions.appendChild(tomorrowBtn);
      }

      const weekBtn = createEl('button', 'secondary-btn btn-xs', 'Move to Week');
      weekBtn.type = 'button';
      weekBtn.addEventListener('click', () => handleRolloverTask(task.id, 'week'));
      barActions.appendChild(weekBtn);

      rolloverBar.appendChild(barActions);
      row.appendChild(rolloverBar);
    }

    dom.taskList.appendChild(row);
  }
}

function buildTaskInlineEditor(task) {
  const form = createEl('form', 'inline-edit-form');
  form.noValidate = true;

  const titleInput = createEl('input', 'text-input inline-edit-title');
  titleInput.type = 'text';
  titleInput.value = task.title;
  titleInput.maxLength = 280;
  titleInput.setAttribute('aria-label', 'Edit task title');

  const controlsRow = createEl('div', 'inline-edit-row');

  const horizonGroup = createEl('div', 'tag-select-group');
  horizonGroup.appendChild(createEl('span', 'tag-label', 'Horizon'));
  const horizonSelect = createEl('select', 'compact-select');
  horizonSelect.setAttribute('aria-label', 'Edit task horizon');
  populateSelectOptions(
    horizonSelect,
    [
      ['day', 'Day'],
      ['week', 'Week'],
      ['month', 'Month'],
      ['year', 'Year'],
    ],
    task.horizon
  );
  horizonGroup.appendChild(horizonSelect);

  const energyGroup = createEl('div', 'tag-select-group');
  energyGroup.appendChild(createEl('span', 'tag-label', 'Energy'));
  const energySelect = createEl('select', 'compact-select');
  energySelect.setAttribute('aria-label', 'Edit task energy');
  populateSelectOptions(
    energySelect,
    [
      ['', 'Any energy'],
      ['deep-focus', 'Deep Focus'],
      ['low-energy', 'Low Energy'],
      ['casual', 'Casual'],
    ],
    task.energy || ''
  );
  energyGroup.appendChild(energySelect);

  controlsRow.appendChild(horizonGroup);
  controlsRow.appendChild(energyGroup);

  const actionsRow = createEl('div', 'inline-edit-actions');
  const cancelBtn = createEl('button', 'ghost-btn btn-xs', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', () => {
    editingTaskId = null;
    renderTasks();
  });

  const saveBtn = createEl('button', 'primary-btn btn-xs', 'Save');
  saveBtn.type = 'submit';

  actionsRow.appendChild(cancelBtn);
  actionsRow.appendChild(saveBtn);

  form.appendChild(titleInput);
  form.appendChild(controlsRow);
  form.appendChild(actionsRow);

  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      editingTaskId = null;
      renderTasks();
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const nextTitle = titleInput.value.trim();
    if (!nextTitle) {
      showToast('Task title cannot be empty.', { variant: 'error' });
      titleInput.focus();
      return;
    }

    const prevHorizon = task.horizon;
    const nextHorizon = horizonSelect.value || task.horizon;
    const nextEnergy = energySelect.value || null;

    task.title = nextTitle.slice(0, 280);
    task.horizon = nextHorizon;
    task.energy = nextEnergy;
    if (nextHorizon !== 'day') {
      task.rolledToTomorrowDate = null;
    }
    task.updatedAt = new Date().toISOString();

    if (prevHorizon === 'day' || nextHorizon === 'day') {
      syncDailyStreak(state);
    }

    editingTaskId = null;
    if (persistState()) {
      renderStreakBadge();
      renderTasks();
      showToast('Task updated.', { variant: 'success' });
    }
  });

  return form;
}

function handleAddTask(event) {
  event.preventDefault();
  const title = dom.taskInput.value.trim();
  if (!title) {
    dom.taskInput.focus();
    return;
  }

  const horizon = dom.taskHorizonSelect.value || state.settings.activeHorizon || 'day';
  const energy = dom.taskEnergySelect.value || null;
  const now = new Date().toISOString();

  const newTask = {
    id: generateUUID(),
    title: title.slice(0, 280),
    horizon,
    completed: false,
    completedAt: null,
    energy,
    rolledToTomorrowDate: null,
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };

  state.tasks.unshift(newTask);
  state.settings.activeHorizon = horizon;
  openRolloverTaskId = null;

  if (persistState()) {
    dom.taskInput.value = '';
    renderTasks();
  } else {
    state.tasks.shift();
  }
}

function handleToggleTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId && !t.deleted);
  if (!task) return;

  const wasDayAllDone =
    task.horizon === 'day' &&
    getActiveTasksByHorizon('day').length > 0 &&
    getActiveTasksByHorizon('day').every((t) => t.completed);

  const now = new Date().toISOString();
  task.completed = !task.completed;
  task.completedAt = task.completed ? now : null;
  if (task.completed) {
    task.rolledToTomorrowDate = null;
    if (openRolloverTaskId === task.id) openRolloverTaskId = null;
  }
  task.updatedAt = now;

  if (task.horizon === 'day') {
    syncDailyStreak(state);
  }

  persistState();
  renderStreakBadge();
  renderTasks();

  if (task.horizon === 'day' && task.completed && !wasDayAllDone) {
    const dayTasks = getActiveTasksByHorizon('day');
    if (dayTasks.length > 0 && dayTasks.every((t) => t.completed)) {
      triggerDayCelebrationPulse();
      showToast('All Day tasks completed!', { variant: 'success' });
    }
  }
}

function handleRolloverTask(taskId, target) {
  const task = state.tasks.find((t) => t.id === taskId && !t.deleted);
  if (!task) return;

  const now = new Date().toISOString();
  const today = getLocalDateString();

  if (target === 'tomorrow') {
    task.rolledToTomorrowDate = addDaysToLocalDate(today, 1);
    task.updatedAt = now;
    openRolloverTaskId = null;
    persistState();
    renderTasks();
    showToast('Pushed to Tomorrow (kept in Day with badge).');
  } else if (target === 'today') {
    task.rolledToTomorrowDate = null;
    task.updatedAt = now;
    openRolloverTaskId = null;
    persistState();
    renderTasks();
    showToast('Returned to Today.');
  } else if (target === 'week') {
    task.horizon = 'week';
    task.rolledToTomorrowDate = null;
    task.updatedAt = now;
    openRolloverTaskId = null;
    persistState();
    renderTasks();
    showToast('Moved task to Week horizon.');
  }
}

function handleDeleteTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId && !t.deleted);
  if (!task) return;

  const now = new Date().toISOString();
  task.deleted = true;
  task.updatedAt = now;
  if (openRolloverTaskId === task.id) openRolloverTaskId = null;

  if (task.horizon === 'day') {
    syncDailyStreak(state);
  }

  persistState();
  renderStreakBadge();
  renderTasks();

  showToast('Task removed.', {
    undoLabel: 'Undo',
    onUndo: () => {
      task.deleted = false;
      task.updatedAt = new Date().toISOString();
      if (task.horizon === 'day') syncDailyStreak(state);
      persistState();
      renderStreakBadge();
      renderTasks();
    },
  });
}

/* ==========================================================================
   UNIVERSAL LIBRARY (LINK, COMPRESSED IMAGE, READ-ABOUT, YOUTUBE VIDEO)
   ========================================================================== */

/**
 * Safely parses YouTube video IDs from watch, youtu.be, shorts, or embed URLs.
 * Returns null for non-YouTube URLs so callers fall back cleanly.
 * @param {string} urlString
 * @returns {string | null}
 */
function extractYouTubeId(urlString) {
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    let candidate = null;

    if (host === 'youtu.be') {
      candidate = parsed.pathname.split('/').filter(Boolean)[0] || null;
    } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
      if (parsed.pathname === '/watch') {
        candidate = parsed.searchParams.get('v');
      } else if (parsed.pathname.startsWith('/shorts/')) {
        candidate = parsed.pathname.split('/')[2] || null;
      } else if (parsed.pathname.startsWith('/embed/')) {
        candidate = parsed.pathname.split('/')[2] || null;
      }
    }

    if (candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate)) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

function getHostnameLabel(urlString) {
  try {
    return new URL(urlString).hostname.replace(/^www\./, '');
  } catch {
    return urlString;
  }
}

/**
 * Compresses an uploaded image file via HTML5 <canvas> (max width 600px, quality ~0.7).
 * Rejects cleanly if the resulting base64 data URL still exceeds 150KB.
 * @param {File} file
 * @returns {Promise<{ dataUrl: string, bytes: number, format: string }>}
 */
function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (PNG, JPG, WebP, GIF).'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const scale = img.naturalWidth > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / img.naturalWidth : 1;
        const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
        const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas image compression is unavailable in this browser.');
        }

        ctx.drawImage(img, 0, 0, targetW, targetH);

        // Prefer WebP (~0.7 quality), fall back to JPEG (~0.7 quality) if unsupported
        let dataUrl = canvas.toDataURL('image/webp', IMAGE_QUALITY);
        let format = 'WebP';
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', IMAGE_QUALITY);
          format = 'JPEG';
        }

        const bytes = new Blob([dataUrl]).size;
        if (bytes > MAX_COMPRESSED_IMAGE_BYTES) {
          const kb = (bytes / 1024).toFixed(1);
          reject(
            new Error(
              `Compressed image is ${kb} KB, which exceeds the 150 KB local storage limit. Please pick a smaller image or use an image URL.`
            )
          );
          return;
        }

        resolve({ dataUrl, bytes, format });
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Could not compress this image.'));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode the selected image file.'));
    };

    img.src = objectUrl;
  });
}

function getActiveLibraryItems() {
  return state.library.filter((item) => !item.deleted);
}

function pickRediscoverItem(excludeCurrent = false) {
  const active = getActiveLibraryItems();
  if (active.length === 0) {
    rediscoverItemId = null;
    return null;
  }

  // Sort oldest-first so "Rediscover" gently surfaces older stashed items
  const oldestFirst = [...active].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  let pool = oldestFirst;
  if (excludeCurrent && oldestFirst.length > 1) {
    pool = oldestFirst.filter((item) => item.id !== rediscoverItemId);
  } else if (!excludeCurrent && rediscoverItemId) {
    const existing = active.find((item) => item.id === rediscoverItemId);
    if (existing) return existing;
  }

  // Prefer older 75% of items when pool has 4+ items so newly added items don't dominate
  const weightedPool = !excludeCurrent && pool.length >= 4 ? pool.slice(0, Math.ceil(pool.length * 0.75)) : pool;
  const chosen = weightedPool[Math.floor(Math.random() * weightedPool.length)];
  rediscoverItemId = chosen.id;
  return chosen;
}

function renderRediscoverCard(forceShuffle = false) {
  const item = pickRediscoverItem(forceShuffle);
  clearChildren(dom.rediscoverBody);

  if (!item) {
    dom.rediscoverBody.appendChild(
      createEl('p', 'rediscover-excerpt', 'Save links, notes, images, or videos to rediscover them here.')
    );
    dom.shuffleBtn.disabled = true;
    return;
  }

  dom.shuffleBtn.disabled = getActiveLibraryItems().length <= 1;

  const topLine = createEl('div', 'task-meta-row');
  topLine.appendChild(createEl('span', 'lib-type-pill', LIBRARY_TYPE_LABELS[item.type] || item.type));
  if (item.energy && ENERGY_LABELS[item.energy]) {
    topLine.appendChild(createEl('span', `energy-chip energy-chip-${item.energy}`, ENERGY_LABELS[item.energy]));
  }
  dom.rediscoverBody.appendChild(topLine);

  dom.rediscoverBody.appendChild(createEl('p', 'rediscover-title', item.title));

  if (item.type === 'read' && item.content) {
    dom.rediscoverBody.appendChild(createEl('p', 'rediscover-excerpt', item.content));
  } else if (item.type === 'image') {
    const src = item.imageSource === 'upload' ? item.content : item.url;
    if (src) {
      const thumb = createEl('img', 'rediscover-thumb');
      thumb.src = src;
      thumb.alt = item.title;
      thumb.loading = 'lazy';
      dom.rediscoverBody.appendChild(thumb);
    }
  } else if ((item.type === 'link' || item.type === 'video') && item.url) {
    const anchor = createEl('a', 'lib-link-anchor', `${getHostnameLabel(item.url)} ↗`);
    anchor.href = item.url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    dom.rediscoverBody.appendChild(anchor);
  }

  if (item.badges && item.badges.length > 0) {
    const badgeRow = createEl('div', 'badge-row');
    for (const badge of item.badges) {
      badgeRow.appendChild(createEl('span', 'category-badge', `#${badge}`));
    }
    dom.rediscoverBody.appendChild(badgeRow);
  }
}

function renderLibraryBadgeFilters() {
  const activeItems = getActiveLibraryItems();
  const badgeCounts = new Map();
  for (const item of activeItems) {
    for (const b of item.badges || []) {
      badgeCounts.set(b, (badgeCounts.get(b) || 0) + 1);
    }
  }

  if (libraryBadgeFilter && !badgeCounts.has(libraryBadgeFilter)) {
    libraryBadgeFilter = null;
  }

  clearChildren(dom.libraryBadgeFilters);
  if (badgeCounts.size === 0) return;

  const sortedBadges = Array.from(badgeCounts.entries()).sort((a, b) => b[1] - a[1]);
  for (const [badge] of sortedBadges) {
    const pill = createEl(
      'button',
      `badge-filter-pill${libraryBadgeFilter === badge ? ' is-active' : ''}`,
      `#${badge}`
    );
    pill.type = 'button';
    pill.setAttribute('aria-pressed', String(libraryBadgeFilter === badge));
    pill.addEventListener('click', () => {
      libraryBadgeFilter = libraryBadgeFilter === badge ? null : badge;
      renderLibrary();
    });
    dom.libraryBadgeFilters.appendChild(pill);
  }
}

function formatSavedDate(isoString) {
  try {
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(isoString));
  } catch {
    return '';
  }
}

function buildLibraryInlineEditor(item) {
  const form = createEl('form', 'inline-edit-form');
  form.noValidate = true;

  const titleField = createEl('div', 'form-field');
  titleField.appendChild(createEl('span', 'field-label', 'Title'));
  const titleInput = createEl('input', 'text-input inline-edit-lib-title');
  titleInput.type = 'text';
  titleInput.value = item.title;
  titleInput.maxLength = 180;
  titleInput.setAttribute('aria-label', 'Edit library item title');
  titleField.appendChild(titleInput);
  form.appendChild(titleField);

  let urlInput = null;
  let noteInput = null;

  if (item.type === 'link' || item.type === 'video' || (item.type === 'image' && item.imageSource === 'url')) {
    const urlField = createEl('div', 'form-field');
    urlField.appendChild(createEl('span', 'field-label', item.type === 'video' ? 'Video URL' : 'URL'));
    urlInput = createEl('input', 'text-input');
    urlInput.type = 'text';
    urlInput.value = item.url || '';
    urlInput.setAttribute('aria-label', 'Edit URL');
    urlField.appendChild(urlInput);
    form.appendChild(urlField);
  } else if (item.type === 'read') {
    const noteField = createEl('div', 'form-field');
    noteField.appendChild(createEl('span', 'field-label', 'Note or Excerpt'));
    noteInput = createEl('textarea', 'text-area');
    noteInput.rows = 3;
    noteInput.maxLength = 6000;
    noteInput.value = item.content || '';
    noteInput.setAttribute('aria-label', 'Edit note text');
    noteField.appendChild(noteInput);
    form.appendChild(noteField);
  }

  const metaGrid = createEl('div', 'inline-edit-grid');

  const badgesField = createEl('div', 'form-field');
  badgesField.appendChild(createEl('span', 'field-label', 'Category Badges'));
  const badgesInput = createEl('input', 'text-input');
  badgesInput.type = 'text';
  badgesInput.value = (item.badges || []).join(', ');
  badgesInput.placeholder = 'design, notes';
  badgesInput.setAttribute('aria-label', 'Edit category badges');
  badgesField.appendChild(badgesInput);

  const energyField = createEl('div', 'form-field');
  energyField.appendChild(createEl('span', 'field-label', 'Energy'));
  const energySelect = createEl('select', 'compact-select full-select');
  energySelect.setAttribute('aria-label', 'Edit energy tag');
  populateSelectOptions(
    energySelect,
    [
      ['', 'Any energy'],
      ['deep-focus', 'Deep Focus'],
      ['low-energy', 'Low Energy'],
      ['casual', 'Casual'],
    ],
    item.energy || ''
  );
  energyField.appendChild(energySelect);

  metaGrid.appendChild(badgesField);
  metaGrid.appendChild(energyField);
  form.appendChild(metaGrid);

  const actionsRow = createEl('div', 'inline-edit-actions');
  const cancelBtn = createEl('button', 'ghost-btn btn-xs', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', () => {
    editingLibraryId = null;
    renderLibrary();
  });

  const saveBtn = createEl('button', 'primary-btn btn-xs', 'Save');
  saveBtn.type = 'submit';

  actionsRow.appendChild(cancelBtn);
  actionsRow.appendChild(saveBtn);
  form.appendChild(actionsRow);

  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      editingLibraryId = null;
      renderLibrary();
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const nextTitle = titleInput.value.trim();
    if (!nextTitle) {
      showToast('Title cannot be empty.', { variant: 'error' });
      titleInput.focus();
      return;
    }

    if (urlInput) {
      const checked = normalizeSafeUrl(urlInput.value);
      if (!checked.ok) {
        showToast(checked.error || 'Please enter a valid URL.', { variant: 'error' });
        urlInput.focus();
        return;
      }
      if (item.url !== checked.url) {
        loadedVideoIds.delete(item.id);
      }
      item.url = checked.url;
    }

    if (noteInput) {
      const nextContent = noteInput.value.trim();
      if (!nextContent) {
        showToast('Note text cannot be empty.', { variant: 'error' });
        noteInput.focus();
        return;
      }
      item.content = nextContent.slice(0, 6000);
    }

    item.title = nextTitle.slice(0, 180);
    item.badges = Array.from(
      new Set(
        badgesInput.value
          .split(',')
          .map((b) => b.trim().toLowerCase().slice(0, 28))
          .filter(Boolean)
      )
    ).slice(0, 8);
    item.energy = energySelect.value || null;
    item.updatedAt = new Date().toISOString();

    editingLibraryId = null;
    if (persistState()) {
      renderLibrary();
      showToast('Library item updated.', { variant: 'success' });
    }
  });

  return form;
}

function buildLibraryCard(item) {
  const card = createEl('article', 'lib-card');
  card.dataset.libraryId = item.id;

  const moodState = getMoodStateForEnergy(item.energy);
  if (moodState) card.setAttribute('data-mood-state', moodState);

  if (editingLibraryId === item.id) {
    card.appendChild(buildLibraryInlineEditor(item));
    return card;
  }

  // Header
  const top = createEl('div', 'lib-card-top');
  const heading = createEl('div', 'lib-card-heading');
  heading.appendChild(createEl('span', 'lib-type-pill', LIBRARY_TYPE_LABELS[item.type] || item.type));
  heading.appendChild(createEl('h3', 'lib-card-title', item.title));

  const cardActions = createEl('div', 'task-actions');

  const editBtn = createEl('button', 'task-action-btn');
  editBtn.type = 'button';
  editBtn.title = 'Edit item';
  editBtn.setAttribute('aria-label', `Edit ${item.title}`);
  editBtn.appendChild(createEditSvg());
  editBtn.addEventListener('click', () => {
    editingLibraryId = item.id;
    renderLibrary();
    const input = dom.libraryList.querySelector('.inline-edit-lib-title');
    if (input) input.focus();
  });

  const delBtn = createEl('button', 'task-action-btn is-danger', '×');
  delBtn.type = 'button';
  delBtn.title = 'Remove item';
  delBtn.setAttribute('aria-label', `Delete ${item.title}`);
  delBtn.addEventListener('click', () => handleDeleteLibraryItem(item.id));

  cardActions.appendChild(editBtn);
  cardActions.appendChild(delBtn);

  top.appendChild(heading);
  top.appendChild(cardActions);
  card.appendChild(top);

  // Type-specific body
  if (item.type === 'link') {
    const anchor = createEl('a', 'lib-link-anchor', `${getHostnameLabel(item.url)} ↗`);
    anchor.href = item.url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    card.appendChild(anchor);
  } else if (item.type === 'read') {
    const isExpanded = expandedReadIds.has(item.id);
    const noteEl = createEl('p', `lib-note-text${!isExpanded && item.content.length > 220 ? ' is-clamped' : ''}`, item.content);
    card.appendChild(noteEl);

    if (item.content.length > 220) {
      const toggleBtn = createEl('button', 'ghost-btn btn-xs', isExpanded ? 'Show less' : 'Read more');
      toggleBtn.type = 'button';
      toggleBtn.style.alignSelf = 'flex-start';
      toggleBtn.addEventListener('click', () => {
        if (expandedReadIds.has(item.id)) {
          expandedReadIds.delete(item.id);
        } else {
          expandedReadIds.add(item.id);
        }
        renderLibrary();
      });
      card.appendChild(toggleBtn);
    }
  } else if (item.type === 'image') {
    const src = item.imageSource === 'upload' ? item.content : item.url;
    const imgBtn = createEl('button', 'lib-image-btn');
    imgBtn.type = 'button';
    imgBtn.setAttribute('aria-label', `Expand image: ${item.title}`);

    const img = createEl('img', 'lib-image-media');
    img.src = src;
    img.alt = item.title;
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      clearChildren(imgBtn);
      imgBtn.appendChild(createEl('p', 'empty-state-copy', 'Image could not be loaded.'));
    });

    imgBtn.appendChild(img);
    imgBtn.addEventListener('click', () => openLightbox(src, item.title));
    card.appendChild(imgBtn);
  } else if (item.type === 'video') {
    const ytId = extractYouTubeId(item.url);
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

    if (ytId && isOnline && loadedVideoIds.has(item.id)) {
      const frameWrap = createEl('div', 'video-embed-frame');
      const iframe = document.createElement('iframe');
      iframe.src = `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1`;
      iframe.title = item.title;
      iframe.loading = 'lazy';
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      iframe.setAttribute(
        'allow',
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
      );
      iframe.allowFullscreen = true;
      frameWrap.appendChild(iframe);
      card.appendChild(frameWrap);

      const fallbackLink = createEl('a', 'lib-link-anchor', 'Open on YouTube ↗');
      fallbackLink.href = item.url;
      fallbackLink.target = '_blank';
      fallbackLink.rel = 'noopener noreferrer';
      card.appendChild(fallbackLink);
    } else if (ytId && isOnline) {
      // Lightweight click-to-load YouTube facade (zero eager iframe in DOM)
      const facadeBtn = createEl('button', 'video-facade-btn');
      facadeBtn.type = 'button';
      facadeBtn.setAttribute('aria-label', `Play YouTube video: ${item.title}`);

      facadeBtn.appendChild(createEl('span', 'video-facade-play', '▶'));
      const copy = createEl('div', 'video-facade-copy');
      copy.appendChild(createEl('span', 'video-facade-title', 'Play YouTube video'));
      copy.appendChild(createEl('span', 'video-facade-sub', 'Click to load privacy-enhanced embed'));
      facadeBtn.appendChild(copy);

      facadeBtn.addEventListener('click', () => {
        loadedVideoIds.add(item.id);
        renderLibrary();
      });
      card.appendChild(facadeBtn);

      const fallbackLink = createEl('a', 'lib-link-anchor', 'Open on YouTube ↗');
      fallbackLink.href = item.url;
      fallbackLink.target = '_blank';
      fallbackLink.rel = 'noopener noreferrer';
      card.appendChild(fallbackLink);
    } else {
      const fallbackCard = createEl('a', 'video-fallback-card');
      fallbackCard.href = item.url;
      fallbackCard.target = '_blank';
      fallbackCard.rel = 'noopener noreferrer';

      const left = createEl('div', 'video-fallback-left');
      left.appendChild(createEl('span', 'video-play-badge', '▶'));
      left.appendChild(
        createEl(
          'span',
          'video-fallback-url',
          ytId && !isOnline ? 'Offline — open video when back online' : getHostnameLabel(item.url)
        )
      );

      fallbackCard.appendChild(left);
      fallbackCard.appendChild(createEl('span', 'lib-link-anchor', 'Watch ↗'));
      card.appendChild(fallbackCard);
    }
  }

  // Footer: Badges + Energy + Date
  const footer = createEl('div', 'lib-card-footer');
  const badgeRow = createEl('div', 'badge-row');

  if (item.energy && ENERGY_LABELS[item.energy]) {
    badgeRow.appendChild(createEl('span', `energy-chip energy-chip-${item.energy}`, ENERGY_LABELS[item.energy]));
  }
  for (const badge of item.badges || []) {
    badgeRow.appendChild(createEl('span', 'category-badge', `#${badge}`));
  }

  footer.appendChild(badgeRow);
  footer.appendChild(createEl('span', 'lib-date-label', formatSavedDate(item.createdAt)));
  card.appendChild(footer);

  return card;
}

function renderLibrary() {
  const activeItems = getActiveLibraryItems();
  dom.libraryTotalBadge.textContent = String(activeItems.length);

  renderRediscoverCard(false);
  renderLibraryBadgeFilters();

  const q = librarySearchQuery.trim().toLowerCase();
  const filtered = activeItems
    .filter((item) => {
      if (libraryTypeFilter !== 'all' && item.type !== libraryTypeFilter) return false;
      if (libraryBadgeFilter && !(item.badges || []).includes(libraryBadgeFilter)) return false;
      if (q) {
        const haystack = [
          item.title,
          item.type === 'read' ? item.content : '',
          item.url || '',
          ...(item.badges || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  clearChildren(dom.libraryList);

  if (filtered.length === 0) {
    const empty = createEl('div', 'empty-state');
    empty.appendChild(
      createEl('p', 'empty-state-title', activeItems.length === 0 ? 'Your stash is empty' : 'No matching items')
    );
    empty.appendChild(
      createEl(
        'p',
        'empty-state-copy',
        activeItems.length === 0
          ? 'Tap "+ Stash" to save links, compressed images, notes, or videos.'
          : 'Try clearing your search or filter badges.'
      )
    );
    dom.libraryList.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    dom.libraryList.appendChild(buildLibraryCard(item));
  }
}

function setComposerType(nextType) {
  composerType = nextType;
  dom.libraryComposer.querySelectorAll('[data-lib-type]').forEach((btn) => {
    const active = btn.getAttribute('data-lib-type') === nextType;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  const isUrlType = nextType === 'link' || nextType === 'video';
  dom.libUrlField.hidden = !isUrlType;
  dom.libImageField.hidden = nextType !== 'image';
  dom.libReadField.hidden = nextType !== 'read';

  if (nextType === 'link') {
    dom.libUrlLabel.textContent = 'Link URL';
    dom.libUrlInput.placeholder = 'example.com/article';
    dom.libUrlHint.textContent = 'Missing https:// will be added automatically.';
  } else if (nextType === 'video') {
    dom.libUrlLabel.textContent = 'Video URL (YouTube or External)';
    dom.libUrlInput.placeholder = 'https://youtu.be/... or https://youtube.com/watch?v=...';
    dom.libUrlHint.textContent = 'YouTube watch, youtu.be, and Shorts embed via youtube-nocookie.com. Video uploads are disabled.';
  }
}

function resetComposer() {
  dom.libTitleInput.value = '';
  dom.libUrlInput.value = '';
  dom.libImageUrlInput.value = '';
  dom.libImageFileInput.value = '';
  dom.libReadInput.value = '';
  dom.libBadgesInput.value = '';
  dom.libEnergySelect.value = '';
  clearPendingImageUpload();
}

function clearPendingImageUpload() {
  pendingCompressedImage = null;
  dom.libImageFileInput.value = '';
  dom.libImagePreviewWrap.hidden = true;
  dom.libImagePreview.removeAttribute('src');
  dom.libImageClearBtn.hidden = true;
  dom.libImageStatus.textContent = 'Auto-resized to ≤600px, max 150KB';
  dom.libImageStatus.classList.remove('is-error');
}

function toggleComposer(open) {
  const shouldOpen = open !== undefined ? open : dom.libraryComposer.hidden;
  dom.libraryComposer.hidden = !shouldOpen;
  dom.toggleComposerBtn.setAttribute('aria-expanded', String(shouldOpen));
  if (shouldOpen) {
    setComposerType(composerType);
    dom.libTitleInput.focus();
  }
}

async function handleImageFileSelected(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  dom.libImageStatus.textContent = 'Compressing image…';
  dom.libImageStatus.classList.remove('is-error');

  try {
    const compressed = await compressImageFile(file);
    pendingCompressedImage = compressed;
    dom.libImageUrlInput.value = '';
    dom.libImagePreview.src = compressed.dataUrl;
    dom.libImagePreviewWrap.hidden = false;
    dom.libImageClearBtn.hidden = false;
    dom.libImageStatus.textContent = `Ready: ${(compressed.bytes / 1024).toFixed(1)} KB (${compressed.format})`;
  } catch (err) {
    clearPendingImageUpload();
    const message = err instanceof Error ? err.message : 'Image compression failed.';
    dom.libImageStatus.textContent = message;
    dom.libImageStatus.classList.add('is-error');
    showToast(message, { variant: 'error', duration: 5500 });
  }
}

function handleSaveLibraryItem(event) {
  event.preventDefault();

  const title = dom.libTitleInput.value.trim();
  if (!title) {
    showToast('Please enter a title for your library item.', { variant: 'error' });
    dom.libTitleInput.focus();
    return;
  }

  let url = '';
  let content = '';
  let imageSource = null;

  if (composerType === 'link' || composerType === 'video') {
    const checked = normalizeSafeUrl(dom.libUrlInput.value);
    if (!checked.ok) {
      showToast(checked.error || 'Please enter a valid URL.', { variant: 'error' });
      dom.libUrlInput.focus();
      return;
    }
    url = checked.url;
  } else if (composerType === 'image') {
    if (pendingCompressedImage) {
      content = pendingCompressedImage.dataUrl;
      imageSource = 'upload';
    } else if (dom.libImageUrlInput.value.trim()) {
      const checked = normalizeSafeUrl(dom.libImageUrlInput.value);
      if (!checked.ok) {
        showToast(checked.error || 'Please enter a valid image URL.', { variant: 'error' });
        dom.libImageUrlInput.focus();
        return;
      }
      url = checked.url;
      imageSource = 'url';
    } else {
      showToast('Provide an image URL or upload an image file.', { variant: 'error' });
      return;
    }
  } else if (composerType === 'read') {
    content = dom.libReadInput.value.trim();
    if (!content) {
      showToast('Please enter a note or excerpt to save.', { variant: 'error' });
      dom.libReadInput.focus();
      return;
    }
  }

  const badges = Array.from(
    new Set(
      dom.libBadgesInput.value
        .split(',')
        .map((b) => b.trim().toLowerCase().slice(0, 28))
        .filter(Boolean)
    )
  ).slice(0, 8);

  const energy = dom.libEnergySelect.value || null;
  const now = new Date().toISOString();

  const newItem = {
    id: generateUUID(),
    type: composerType,
    title: title.slice(0, 180),
    url,
    content: content.slice(0, 220000),
    imageSource,
    badges,
    energy,
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };

  state.library.unshift(newItem);
  if (persistState()) {
    resetComposer();
    toggleComposer(false);
    renderLibrary();
    showToast(`Saved "${newItem.title}" to Library.`, { variant: 'success' });
  } else {
    state.library.shift();
  }
}

function handleDeleteLibraryItem(itemId) {
  const item = state.library.find((entry) => entry.id === itemId && !entry.deleted);
  if (!item) return;

  // Immediately strip base64 image payload from storage while keeping metadata tombstone;
  // retain an ephemeral in-memory copy solely for the short Undo toast window.
  const strippedImagePayload = item.type === 'image' ? item.content : null;
  item.deleted = true;
  if (item.type === 'image') {
    item.content = '';
  }
  item.updatedAt = new Date().toISOString();
  if (rediscoverItemId === item.id) rediscoverItemId = null;
  if (editingLibraryId === item.id) editingLibraryId = null;

  persistState();
  renderLibrary();

  showToast('Item removed from Library.', {
    undoLabel: 'Undo',
    onUndo: () => {
      item.deleted = false;
      if (item.type === 'image' && strippedImagePayload) {
        item.content = strippedImagePayload;
      }
      item.updatedAt = new Date().toISOString();
      persistState();
      renderLibrary();
    },
  });
}

/* ==========================================================================
   SETTINGS DRAWER, BACKUP EXPORT / IMPORT & LIGHTBOX
   ========================================================================== */

function updateStorageUsageReadout() {
  const bytes = getStorageUsageBytes();
  const kb = (bytes / 1024).toFixed(1);
  dom.storageUsageText.textContent = `Storage: ${kb} KB used • Schema v${state?.schemaVersion || 1}`;
}

function renderSyncStatus(info = getSyncInfo()) {
  if (!info) return;

  if (dom.headerSyncStatus && dom.headerSyncLabel) {
    dom.headerSyncStatus.setAttribute('data-sync-state', info.status);
    dom.headerSyncLabel.textContent = info.label;
  }

  if (dom.drawerSyncStatus && dom.drawerSyncLabel) {
    dom.drawerSyncStatus.setAttribute('data-sync-state', info.status);
    dom.drawerSyncLabel.textContent = info.label;
  }

  if (dom.syncAccountText && dom.googleSigninBtn && dom.syncSignedInActions) {
    if (info.user) {
      const identity = info.user.email || info.user.displayName || 'Google account';
      const syncedSuffix = info.lastSyncedAt
        ? ` • Last synced ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(info.lastSyncedAt))}`
        : '';
      dom.syncAccountText.textContent = `Signed in as ${identity}${syncedSuffix}`;
      dom.googleSigninBtn.hidden = true;
      dom.syncSignedInActions.hidden = false;
    } else if (!info.configured) {
      dom.syncAccountText.textContent =
        'Cloud sync is ready when you add your Firebase Web config to config.js (see README.md). All changes stay saved locally.';
      dom.googleSigninBtn.hidden = false;
      dom.syncSignedInActions.hidden = true;
    } else {
      dom.syncAccountText.textContent =
        'Sign in with Google to merge and sync tasks, library items, and streaks across Windows and Android.';
      dom.googleSigninBtn.hidden = false;
      dom.syncSignedInActions.hidden = true;
    }
  }
}

function handleIncomingCloudState(nextState) {
  state = nextState;
  rediscoverItemId = null;
  openRolloverTaskId = null;
  editingTaskId = null;
  editingLibraryId = null;
  applyTheme();
  renderMoodPills();
  updateAmbientHeader();
  renderTasks();
  renderLibrary();
  updateStorageUsageReadout();
}

async function handleGoogleSignIn() {
  const result = await signInWithGoogle();
  if (!result.ok) {
    showToast(result.error || 'Could not sign in with Google.', { variant: 'error', duration: 5500 });
    return;
  }
  showToast('Signed in — merging local and cloud data…', { variant: 'success' });
}

async function handleSyncNow() {
  const ok = await flushPendingSync();
  if (ok) {
    showToast('Cloud sync complete.', { variant: 'success' });
  } else {
    const info = getSyncInfo();
    showToast(
      info.status === 'offline'
        ? 'Offline — changes are saved locally and will sync automatically when online.'
        : 'Sync deferred — changes remain safely saved locally.',
      { variant: 'info' }
    );
  }
}

async function handleGoogleSignOut() {
  await signOutCloud();
  showToast('Signed out. Your local data remains safely stored on this device.');
}

function openSettingsDrawer() {
  updateStorageUsageReadout();
  renderSyncStatus();
  dom.drawerBackdrop.hidden = false;
  dom.settingsDrawer.hidden = false;
  dom.closeSettingsBtn.focus();
}

function closeSettingsDrawer() {
  dom.drawerBackdrop.hidden = true;
  dom.settingsDrawer.hidden = true;
}

function handleExportBackup() {
  const jsonText = exportBackupJson(state);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `kosmo-backup-${getLocalDateString()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('JSON backup exported.', { variant: 'success' });
}

function openImportModal(validatedState) {
  pendingImportState = validatedState;
  const activeTasks = validatedState.tasks.filter((t) => !t.deleted).length;
  const activeLibrary = validatedState.library.filter((i) => !i.deleted).length;
  const archivedCount =
    validatedState.tasks.length - activeTasks + (validatedState.library.length - activeLibrary);

  const taskWord = activeTasks === 1 ? 'task' : 'tasks';
  const libWord = activeLibrary === 1 ? 'library item' : 'library items';
  const archivedSuffix = archivedCount > 0 ? ` (${archivedCount} archived)` : '';
  dom.importSummary.textContent = `Found ${activeTasks} ${taskWord} and ${activeLibrary} ${libWord}${archivedSuffix}.`;

  dom.importBackdrop.hidden = false;
  dom.importModal.hidden = false;
  dom.importMergeBtn.focus();
}

function closeImportModal() {
  pendingImportState = null;
  dom.importBackdrop.hidden = true;
  dom.importModal.hidden = true;
}

function applyImportedState(mode) {
  if (!pendingImportState) return;

  const previousState = state;
  const nextState =
    mode === 'merge' ? mergeStates(state, pendingImportState) : pendingImportState;

  state = nextState;
  if (!persistState()) {
    state = previousState;
    return;
  }

  closeImportModal();
  rediscoverItemId = null;
  openRolloverTaskId = null;
  editingTaskId = null;
  editingLibraryId = null;
  loadedVideoIds.clear();

  applyTheme();
  renderMoodPills();
  setActivePanel(state.settings.activePanel, false);
  updateAmbientHeader();
  renderTasks();
  renderLibrary();
  closeSettingsDrawer();
  showToast(
    mode === 'merge' ? 'Backup merged cleanly!' : 'Backup validated and replaced current data!',
    { variant: 'success' }
  );
}

async function handleImportBackup(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const validated = validateAndMigrateBackup(text);
    if (!validated.ok) {
      showToast(`Import blocked: ${validated.error}`, { variant: 'error', duration: 6000 });
      return;
    }

    openImportModal(validated.state);
  } catch {
    showToast('Could not read backup file.', { variant: 'error' });
  }
}

function handleClearCompleted() {
  const now = new Date().toISOString();
  let archivedCount = 0;
  for (const task of state.tasks) {
    if (!task.deleted && task.completed) {
      task.deleted = true;
      task.updatedAt = now;
      archivedCount += 1;
    }
  }
  if (archivedCount === 0) {
    showToast('No completed tasks to archive.');
    return;
  }
  syncDailyStreak(state);
  persistState();
  renderStreakBadge();
  renderTasks();
  showToast(`Archived ${archivedCount} completed ${archivedCount === 1 ? 'task' : 'tasks'}.`);
}

function openLightbox(src, caption) {
  dom.lightboxImg.src = src;
  dom.lightboxImg.alt = caption || 'Image preview';
  dom.lightboxCaption.textContent = caption || '';
  dom.lightbox.hidden = false;
  dom.lightboxClose.focus();
}

function closeLightbox() {
  dom.lightbox.hidden = true;
  dom.lightboxImg.removeAttribute('src');
}

/* ==========================================================================
   SERVICE WORKER LIFECYCLE & IN-APP UPDATE BANNER
   ========================================================================== */

function showUpdateBanner(worker) {
  waitingWorker = worker;
  dom.updateBanner.hidden = false;
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshingForUpdate) return;
    refreshingForUpdate = true;
    window.location.reload();
  });

  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      swRegistration = registration;
      lastUpdateCheckAt = Date.now();

      if (registration.waiting) {
        showUpdateBanner(registration.waiting);
      }

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;

        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(installing);
          }
        });
      });
    } catch (err) {
      // Fail quietly on unsupported origins (e.g. file://), log cleanly on http(s)
      if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        console.warn('Service Worker registration skipped:', err);
      }
    }
  });

  // Check for PWA updates when returning to a long-lived open window (throttled to 1x/hour)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !swRegistration) return;
    const now = Date.now();
    if (now - lastUpdateCheckAt < UPDATE_CHECK_INTERVAL_MS) return;
    lastUpdateCheckAt = now;
    swRegistration.update().catch(() => {});
  });
}

/* ==========================================================================
   EVENT BINDINGS & BOOTSTRAP
   ========================================================================== */

function bindEvents() {
  // Update banner
  dom.updateApplyBtn.addEventListener('click', () => {
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  });
  dom.updateDismissBtn.addEventListener('click', () => {
    dom.updateBanner.hidden = true;
  });

  // Theme choices inside Settings drawer
  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const choice = btn.getAttribute('data-theme-choice');
      if (!choice) return;
      state.settings.themeMode = choice;
      applyTheme();
      persistState();
    });
  });

  // Energy / Mood filter
  dom.moodPills.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mood]');
    if (!btn) return;
    state.settings.energyFilter = btn.getAttribute('data-mood') || 'all';
    persistState();
    renderMoodPills();
    renderTasks();
    renderLibrary();
  });

  // Compact & Mobile panel switchers
  document.querySelectorAll('[data-panel-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActivePanel(btn.getAttribute('data-panel-target'));
    });
  });

  // Horizon tabs
  dom.horizonTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.horizon-tab');
    if (!tab) return;
    const horizon = tab.getAttribute('data-horizon');
    if (!horizon || horizon === state.settings.activeHorizon) return;
    state.settings.activeHorizon = horizon;
    openRolloverTaskId = null;
    persistState();
    renderTasks();
  });

  window.addEventListener('resize', () => {
    requestAnimationFrame(positionHorizonSlider);
  });

  // Quick-add task form
  dom.taskForm.addEventListener('submit', handleAddTask);

  // Library composer
  dom.toggleComposerBtn.addEventListener('click', () => toggleComposer());
  dom.cancelComposerBtn.addEventListener('click', () => {
    resetComposer();
    toggleComposer(false);
  });

  dom.libraryComposer.querySelectorAll('[data-lib-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setComposerType(btn.getAttribute('data-lib-type'));
    });
  });

  dom.libImageFileInput.addEventListener('change', handleImageFileSelected);
  dom.libImageClearBtn.addEventListener('click', clearPendingImageUpload);
  dom.libraryComposer.addEventListener('submit', handleSaveLibraryItem);

  // Rediscover Shuffle
  dom.shuffleBtn.addEventListener('click', () => {
    dom.shuffleBtn.classList.remove('is-spinning');
    void dom.shuffleBtn.offsetWidth;
    dom.shuffleBtn.classList.add('is-spinning');
    renderRediscoverCard(true);
  });

  // Library Search & Type Filter
  dom.librarySearch.addEventListener('input', () => {
    librarySearchQuery = dom.librarySearch.value;
    renderLibrary();
  });

  dom.libraryTypeFilters.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-type-filter]');
    if (!pill) return;
    libraryTypeFilter = pill.getAttribute('data-type-filter') || 'all';
    dom.libraryTypeFilters.querySelectorAll('[data-type-filter]').forEach((btn) => {
      const active = btn.getAttribute('data-type-filter') === libraryTypeFilter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    renderLibrary();
  });

  // Settings drawer, cloud sync & backups
  dom.settingsBtn.addEventListener('click', openSettingsDrawer);
  dom.mobileSettingsBtn.addEventListener('click', openSettingsDrawer);
  dom.headerSyncStatus.addEventListener('click', openSettingsDrawer);
  dom.closeSettingsBtn.addEventListener('click', closeSettingsDrawer);
  dom.drawerBackdrop.addEventListener('click', closeSettingsDrawer);
  dom.googleSigninBtn.addEventListener('click', handleGoogleSignIn);
  dom.syncNowBtn.addEventListener('click', handleSyncNow);
  dom.googleSignoutBtn.addEventListener('click', handleGoogleSignOut);
  dom.exportBackupBtn.addEventListener('click', handleExportBackup);
  dom.importBackupInput.addEventListener('change', handleImportBackup);
  dom.importMergeBtn.addEventListener('click', () => applyImportedState('merge'));
  dom.importReplaceBtn.addEventListener('click', () => applyImportedState('replace'));
  dom.importCancelBtn.addEventListener('click', closeImportModal);
  dom.importCloseBtn.addEventListener('click', closeImportModal);
  dom.importBackdrop.addEventListener('click', closeImportModal);
  dom.clearCompletedBtn.addEventListener('click', handleClearCompleted);

  // Re-render video cards cleanly when network connectivity changes
  window.addEventListener('online', renderLibrary);
  window.addEventListener('offline', renderLibrary);

  // Lightbox
  dom.lightboxClose.addEventListener('click', closeLightbox);
  dom.lightbox.addEventListener('click', (e) => {
    if (e.target === dom.lightbox) closeLightbox();
  });

  // Global Escape key handler
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!dom.importModal.hidden) closeImportModal();
    else if (!dom.lightbox.hidden) closeLightbox();
    else if (!dom.settingsDrawer.hidden) closeSettingsDrawer();
  });
}

function init() {
  cacheDom();
  const loaded = loadState();
  state = loaded.state;

  if (loaded.warning) {
    showToast(loaded.warning, { variant: 'error', duration: 6000 });
  }

  bindEvents();
  applyTheme();
  renderMoodPills();
  setActivePanel(state.settings.activePanel, false);
  updateAmbientHeader();
  renderTasks();
  renderLibrary();
  updateStorageUsageReadout();

  // Keep slider aligned after fonts/layout settle
  requestAnimationFrame(positionHorizonSlider);

  // Refresh ambient clock, day progress, and local-date rollover every 30s
  setInterval(updateAmbientHeader, 30000);

  // Initialize offline-first cloud sync queue and status listeners
  initCloudSync({
    onStateChange: handleIncomingCloudState,
    onStatusChange: renderSyncStatus,
    onNotice: (message, variant) => showToast(message, { variant: variant || 'info', duration: 6000 }),
  });

  registerServiceWorker();
}

init();
