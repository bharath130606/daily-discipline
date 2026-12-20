import {
  FIRST_DATE, LAST_DATE, addDays, calendarDate, isDate, localDate, ordinal, weekday, untilMidnight, weekStart,
} from './calendar.mjs';
import {
  EVERY_DAY, FAILURE, ROUTINES, STARTERS, SUCCESS, WEEKDAYS, addHabit, addStarter,
  archiveHabit, dailySummary, deleteHabit, editHabit, emptyData, isArchived, scheduleAt,
  lifetimeStats, moveHabit, record, restoreHabit, resultLabels, starterExists, statusAt, weeklyStats,
} from './model.mjs';
import { SAVE_KEY, createStore, makeBackup, readBackup, resultCount, withSaveLock } from './persistence.mjs';

import { PERIODS, dailyRows, dayTotals, insights, isScheduled, periodStart, periodStats, recovery } from './workflow.mjs';

const $ = id => document.getElementById(id);
const store = createStore(() => window.localStorage);
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const sizes = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const historyLabels = {
  success: ['✓', 'Success'], failure: ['×', 'Explicit failure'], missed: ['!', 'Missed, unmarked'],
  pending: ['○', 'Pending'], rest: ['–', 'Rest'], inactive: ['/', 'Inactive'], future: ['·', 'Future'],
};
const typeName = type => type === 'build' ? 'Build' : 'Avoid';
const lifetimeCache = new WeakMap();

let today = localDate();
let selected = today;
let monday = weekStart(today);
let midnightTimer;
let session;
let rawDownloaded;
let editing;
let confirmation;
let importMode;
let writing = false;

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function button(text, handler, options = {}) {
  const element = node('button', text, options.className);
  element.type = 'button';
  element.disabled = Boolean(options.disabled);
  if (options.label) element.setAttribute('aria-label', options.label);
  if (options.focus) element.dataset.focus = options.focus;
  element.addEventListener('click', handler);
  return element;
}

function showMessage(id, text = '') {
  const element = $(id);
  element.textContent = text;
  element.hidden = !text;
}

function setDate(id, date) {
  $(id).dateTime = date;
  $(id).textContent = fullDate.format(calendarDate(date));
}

function loaded() {
  return Boolean(session?.data);
}

function load() {
  try {
    const latest = store.read();
    if (session?.raw !== latest.raw) {
      rawDownloaded = undefined;
      recentAction = null;
    }
    session = latest;
    showMessage('storage-message', loaded() ? '' : latest.newer ? 'This save needs a newer version of Daily Discipline. Close older tabs and reopen the app.' : 'The saved data could not be read safely.');
  } catch (error) {
    session = undefined;
    showMessage('storage-message', error.message);
  }
  render();
}

function ratio({ successful, eligible, percent }) {
  return eligible ? `${successful}/${eligible} · ${percent}%` : '—';
}

function cachedLifetime(habit) {
  const cached = lifetimeCache.get(habit);
  if (cached?.today === today) return cached.stats;
  const stats = lifetimeStats(habit, today);
  lifetimeCache.set(habit, { today, stats });
  return stats;
}

function renderBackup() {
  const { data, raw, rollback } = session;
  $('last-export').textContent = data.lastExport ? timestamp.format(new Date(data.lastExport)) : 'Never';
  const bytes = raw === null ? 0 : 2 * (raw.length + SAVE_KEY.length);
  $('storage-size').textContent = bytes < 1024 ? `${bytes} B` : `${sizes.format(bytes / 1024)} KiB`;
  $('restore-save').disabled = !rollback;
}

function focusAfterRender(key) {
  const target = document.querySelector(`[data-focus="${CSS.escape(key)}"]`);
  if (target && !target.disabled) {
    target.focus({ preventScroll: true });
    return document.activeElement === target;
  }
  if (key.endsWith('-clear')) return focusAfterRender(key.replace(/-clear$/, '-success'));
  return false;
}

function refreshClock() {
  const now = new Date();
  const next = localDate(now);
  if (next !== today) {
    if (selected === today) selected = next;
    if (monday === weekStart(today) || monday > weekStart(next)) monday = weekStart(next);
    const oldMonth = today.slice(0, 7) + '-01';
    const newMonth = next.slice(0, 7) + '-01';
    if (month === oldMonth || month > newMonth) month = newMonth;
    today = next;
    render();
  }
  clearTimeout(midnightTimer);
  midnightTimer = setTimeout(refreshClock, untilMidnight(now) + 25);
}

async function persist(action, {
  previous = session, errorId = 'message', success = '', onSuccess, errorPrefix = '',
} = {}) {
  if (!previous) return;
  if (writing) {
    showMessage(errorId, 'A save is in progress. Try again in a moment.');
    return;
  }
  writing = true;
  showMessage(errorId);
  if (errorId !== 'message') showMessage('message');
  showMessage('tool-message');
  try {
    const saved = await withSaveLock(navigator.locks, () => action(previous));
    if (recentAction?.raw === previous.raw && saved.raw !== previous.raw) {
      const affectedBefore = previous.data?.habits.find(habit => habit.id === recentAction.id);
      const affectedAfter = saved.data?.habits.find(habit => habit.id === recentAction.id);
      recentAction = affectedBefore && affectedAfter && saved.rollback === previous.rollback
        && affectedBefore.results === affectedAfter.results
        ? { ...recentAction, raw: saved.raw } : null;
    }
    session = saved;
    rawDownloaded = undefined;
    if (onSuccess) onSuccess(saved);
    showMessage('storage-message');
    showMessage($('tool-dialog').open ? 'tool-message' : 'message', success);
    refreshClock();
    render();
  } catch (error) {
    if (error.code === 'stale' || error.code === 'unverified') load();
    showMessage(errorId === 'message' && $('tool-dialog').open ? 'tool-message' : errorId, errorPrefix + error.message);
  } finally {
    writing = false;
  }
}

function focusTrigger(trigger) {
  if (trigger?.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
  else if (trigger?.dataset.focus && focusAfterRender(trigger.dataset.focus)) return;
  else if (loaded()) $('add-habit').focus({ preventScroll: true });
}

function openHabit(habit, trigger) {
  editing = { habit, previous: session, trigger };
  $('habit-form').reset();
  $('habit-dialog-title').textContent = habit ? 'Edit habit' : 'Add habit';
  $('habit-name').value = habit?.name ?? '';
  $('success-rule').value = habit?.rule ?? '';
  $('habit-type').value = habit?.type ?? 'build';
  $('habit-type').disabled = Boolean(habit);
  $('habit-type-help').hidden = !habit;
  $('habit-type-help').textContent = 'Type is fixed. Schedule changes take effect tomorrow.';
  $('routine').value = habit?.routine ?? 'Anytime';
  $('cue').value = habit?.cue ?? '';
  $('replacement').value = habit?.replacement ?? '';
  $('habit-extra').open = Boolean(habit?.rule || habit?.cue || habit?.replacement);
  const mask = habit?.schedules.at(-1)[1] ?? EVERY_DAY;
  $('schedule').value = [127, 31, 96].includes(mask) ? String(mask) : 'custom';
  for (const input of $('weekdays').querySelectorAll('input')) input.checked = Boolean(mask & Number(input.value));
  updatePreview();
  showMessage('habit-form-error');
  $('habit-dialog').showModal();
}

function confirmAction(options) {
  confirmation = { previous: session, ...options };
  $('confirm-title').textContent = options.title;
  $('confirm-text').textContent = options.description;
  $('confirm-action').textContent = options.label;
  $('confirm-input').value = '';
  $('confirm-input').required = Boolean(options.typed);
  $('confirm-input').hidden = !options.typed;
  $('confirm-label').hidden = !options.typed;
  showMessage('confirm-error');
  $('confirm-dialog').showModal();
}

function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = node('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Keep the URL alive for browsers that process downloads asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function exportBackup() {
  const previous = session;
  const now = new Date();
  const exportedAt = now.toISOString();
  download(makeBackup({ ...previous.data, lastExport: exportedAt }, exportedAt),
    `daily-discipline-backup-${localDate(now)}.json`, 'application/json');
  persist(current => store.save(current, data => ({ ...data, lastExport: exportedAt })), {
    previous, success: 'Backup download started.', errorPrefix: 'Backup download started. Its date could not be saved. ',
  });
}

function chooseBackup(trigger, recovering = false) {
  importMode = { trigger, previous: session, recovering };
  $('backup-file').value = '';
  $('backup-file').click();
}

async function previewImport() {
  const file = $('backup-file').files[0];
  const options = importMode;
  if (!file || !options) return;
  try {
    const data = readBackup(await file.text());
    const habits = data.habits.length;
    const results = resultCount(data);
    const counts = `${habits} ${habits === 1 ? 'habit' : 'habits'} and ${results} recorded ${results === 1 ? 'result' : 'results'}`;
    confirmAction({
      title: 'Import backup?',
      description: options.recovering
        ? `This backup contains ${counts}. It will replace the unreadable save.`
        : `This backup contains ${counts}. It will replace this device’s data and keep the current save for recovery.`,
      label: 'Replace data', ...options, run: previous => options.recovering
        ? store.recover(previous, data) : store.replace(previous, data),
      success: 'Backup imported and verified.',
    });
  } catch (error) {
    showMessage($('tool-dialog').open ? 'tool-message' : 'message', `Import failed. ${error.message}`);
  }
}

function resetData(trigger, recovering = false) {
  confirmAction({
    title: recovering ? 'Start fresh?' : 'Reset all data?',
    description: recovering
      ? 'This will replace the unreadable save with an empty tracker. Keep the raw-data download for recovery.'
      : 'This removes all habits and results from the current save and keeps one previous save for recovery.',
    label: recovering ? 'Start fresh' : 'Reset data', typed: true, trigger,
    run: previous => recovering ? store.recover(previous, emptyData()) : store.replace(previous, emptyData()),
    success: 'The tracker is empty.',
  });
}

for (const [index, name] of WEEKDAYS.entries()) {
  const label = node('label');
  const input = node('input');
  input.type = 'checkbox';
  input.value = 1 << index;
  label.append(input, node('span', name));
  $('weekdays').append(label);
}

$('add-habit').addEventListener('click', event => openHabit(null, event.currentTarget));
$('cancel-habit').addEventListener('click', () => $('habit-dialog').close());
$('habit-dialog').addEventListener('close', () => focusTrigger(editing?.trigger));
$('habit-form').addEventListener('submit', event => {
  event.preventDefault();
  const mask = Array.from($('weekdays').querySelectorAll('input:checked'))
    .reduce((sum, input) => sum | Number(input.value), 0);
  const fields = { name: $('habit-name').value, rule: $('success-rule').value, type: $('habit-type').value,
    mask: $('schedule').value === 'custom' ? mask : Number($('schedule').value),
    routine: $('routine').value, cue: $('cue').value, replacement: $('replacement').value };
  const { habit, previous } = editing;
  persist(snapshot => store.save(snapshot, data => habit
    ? editHabit(data, habit.id, fields, localDate()) : addHabit(data, fields, localDate())), {
    previous, errorId: 'habit-form-error', onSuccess: () => $('habit-dialog').close(),
  });
});

$('cancel-confirm').addEventListener('click', () => $('confirm-dialog').close());
$('confirm-dialog').addEventListener('close', () => focusTrigger(confirmation?.trigger));
$('confirm-form').addEventListener('submit', event => {
  event.preventDefault();
  if (confirmation.typed && $('confirm-input').value !== 'RESET') {
    showMessage('confirm-error', 'Type RESET exactly to confirm.');
    $('confirm-input').focus();
    return;
  }
  const { run, previous, success } = confirmation;
  persist(run, {
    previous, errorId: 'confirm-error', success, onSuccess: () => $('confirm-dialog').close(),
  });
});

$('export-backup').addEventListener('click', exportBackup);
$('import-backup').addEventListener('click', event => chooseBackup(event.currentTarget));
$('backup-file').addEventListener('change', previewImport);
$('restore-save').addEventListener('click', event => confirmAction({
  title: 'Restore previous save?',
  description: 'This brings back the previous save and keeps the current one as the rollback.',
  label: 'Restore save', trigger: event.currentTarget, run: previous => store.restore(previous),
  success: 'Previous save restored.',
}));
$('reset-data').addEventListener('click', event => resetData(event.currentTarget));
$('download-raw').addEventListener('click', () => {
  download(session.raw, `daily-discipline-unreadable-${today}.txt`, 'text/plain');
  rawDownloaded = session.raw;
  render();
});
$('recover-import').addEventListener('click', event => chooseBackup(event.currentTarget, true));
$('recover-reset').addEventListener('click', event => resetData(event.currentTarget, true));
$('recover-previous').addEventListener('click', event => confirmAction({
  title: 'Recover previous save?',
  description: 'This will replace the unreadable save with the validated previous save.',
  label: 'Recover save', trigger: event.currentTarget,
  run: previous => store.recover(previous, previous.rollback), success: 'Previous save recovered.',
}));

window.addEventListener('storage', event => {
  if (event.key !== SAVE_KEY && event.key !== null) return;
  try {
    if (event.storageArea !== window.localStorage) return;
  } catch {
    return;
  }
  load();
});
window.addEventListener('focus', () => {
  refreshClock();
  if (!session) load();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshClock();
});
window.addEventListener('pageshow', refreshClock);


if ('serviceWorker' in navigator) {
  const offline = $('offline-status');
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then(registration => {
    const updateStatus = () => {
      if (navigator.serviceWorker.controller || registration.active?.state === 'activated') {
        offline.textContent = 'Ready on this browser';
      } else if (!registration.installing && !registration.waiting) {
        offline.textContent = 'Setup failed. Reload while online to try again.';
      }
    };
    const watch = () => registration.installing?.addEventListener('statechange', updateStatus);
    navigator.serviceWorker.addEventListener('controllerchange', updateStatus);
    registration.addEventListener('updatefound', watch);
    watch();
    updateStatus();
  }).catch(() => {
    offline.textContent = 'Setup failed. Reload while online to try again.';
  });
} else {
  $('offline-status').textContent = 'Unavailable on this browser or connection';
}

let view = 'today';
let filter = 'all';
let recentAction = null;
let month = today.slice(0, 7) + '-01';
let progressHabit = '';
let period = 'week';
let tool = null;
let toolTrigger;
const collapsed = new Set();
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const titleByTool = {
  manage: 'Manage Habits', archive: 'Archived Habits', starters: 'Starter Habits',
  backup: 'Data & Backup', preferences: 'Preferences', summary: 'Daily Summary',
};

function labeled(element, label) {
  element.setAttribute('aria-label', label);
  return element;
}

function pressed(element, enabled) {
  element.setAttribute('aria-pressed', String(enabled));
  return element;
}

function setView(next) {
  view = next;
  if (next === 'today') {
    selected = today;
    filter = 'all';
  }
  render();
}

function selectDay(day) {
  if (isDate(day)) selected = day;
  filter = 'all';
  render();
}

function dayWindow(start, count) {
  return Array.from({ length: count }, (_, index) => addDays(start, index));
}

function renderToday(habits) {
  const future = selected > today;
  const totals = dayTotals(habits, selected, today);
  const strip = $('date-strip');
  const focus = document.activeElement?.dataset.focus;
  setDate('selected-date', selected);
  $('date-picker').value = selected;
  $('previous-day').disabled = selected === FIRST_DATE;
  $('next-day').disabled = selected === LAST_DATE;
  $('today').hidden = selected === today;
  strip.replaceChildren(...dayWindow(weekStart(selected), 7).map((day, index) => {
    const date = node('span', day?.slice(-2).replace(/^0/, '') ?? '');
    const total = day ? dayTotals(habits, day, today) : null;
    const state = !day || day > today ? 'future' : total.perfect ? 'success' : total.success ? 'partial'
      : total.failure || total.missed ? 'failure' : total.scheduled ? 'pending' : 'rest';
    const control = pressed(button(undefined, () => selectDay(day), {
      disabled: !day, label: day ? `${fullDate.format(calendarDate(day))}, ${day > today ? 'future' : `${total.success} of ${total.scheduled} completed`}` : 'Unavailable',
      focus: `day-${day}`,
    }), day === selected);
    control.append(node('span', WEEKDAYS[index].slice(0, 3)), date, node('span', undefined, `dot ${state}`));
    return control;
  }));

  const summary = $('daily-summary');
  const heading = node('div', undefined, 'summary-heading');
  heading.append(node('strong', totals.scheduled && !future ? `${totals.success} of ${totals.scheduled} completed` :
    totals.scheduled ? `${totals.scheduled} scheduled` : 'No habits scheduled'));
  if (!future && totals.scheduled) heading.append(node('strong', `${totals.percent}%`));
  summary.replaceChildren(heading);
  if (!future && totals.scheduled) {
    const meter = labeled(node('progress'), 'Scheduled habits completed');
    meter.max = totals.scheduled;
    meter.value = totals.success;
    summary.append(meter);
  }
  const summaryText = future ? 'Future date · Read only'
    : !totals.scheduled ? ''
    : totals.perfect ? 'All scheduled habits completed.'
    : totals.allRecorded ? `${totals.failure} unsuccessful · All habits recorded.`
    : !totals.recorded && selected === today ? `${totals.remaining} remaining · No results recorded yet.`
    : [
      `${totals.failure} unsuccessful`,
      selected === today ? `${totals.pending} remaining` : `${totals.missed} unmarked`,
    ].join(' · ');
  if (summaryText) summary.append(node('p', summaryText, 'muted'));

  const futureRows = future ? habits.filter(habit => isScheduled(statusAt(habit, selected, selected)))
    .map(habit => ({ habit, status: 'future' })) : [];
  const rows = future ? futureRows : dailyRows(habits, selected, today, filter);
  $('filters').hidden = future || !totals.scheduled;
  $('undo').disabled = !recentAction;
  $('filters').replaceChildren(...[
    ['all', 'All', totals.scheduled], ['remaining', 'Remaining', totals.remaining], ['recorded', 'Recorded', totals.recorded],
  ].map(([key, label, count]) => pressed(button(`${label} ${count}`, () => {
    filter = key;
    render();
  }, { focus: `filter-${key}` }), filter === key)));

  const content = $('habits');
  content.replaceChildren();
  if (!rows.length && filter !== 'all' && !future) {
    const empty = node('div', undefined, 'filter-empty');
    empty.append(node('p', filter === 'remaining' ? 'All scheduled habits have a recorded result.' : 'No habits recorded for this date.'),
      button('Show all', () => { filter = 'all'; render(); }, { className: 'quiet' }));
    content.append(empty);
  }
  const grouped = session.data.grouped;
  for (const name of grouped ? ROUTINES : ['All habits']) {
    const group = grouped ? rows.filter(({ habit }) => habit.routine === name) : rows;
    if (!group.length) continue;
    const list = node('ul', undefined, 'habit-list');
    list.append(...group.map(renderHabit));
    if (grouped) {
      const source = habits.filter(habit => habit.routine === name);
      const count = dayTotals(source, selected, today);
      const details = node('details', undefined, 'routine');
      details.open = !collapsed.has(name);
      const caption = node('summary');
      caption.append(node('strong', name), node('span', future ? `${count.scheduled} scheduled` :
        `${count.success}/${count.scheduled} completed`, 'muted'));
      details.append(caption, list);
      details.addEventListener('toggle', () => {
        if (!details.isConnected) return;
        if (details.open) collapsed.delete(name);
        else collapsed.add(name);
      });
      content.append(details);
    } else content.append(list);
  }
  const rest = habits.filter(habit => statusAt(habit, selected, future ? selected : today) === 'rest');
  $('rest').hidden = rest.length === 0;
  $('rest-title').textContent = `${selected === today ? 'Rest Today' : 'Rest'} · ${rest.length}`;
  $('rest-list').replaceChildren(...rest.map(habit => node('li', habit.name)));
  $('daily-copy').hidden = future;
  if (focus && !document.activeElement?.dataset.focus) focusAfterRender(focus);
}

function renderHabit({ habit, status }) {
  const row = node('li', undefined, 'habit');
  const info = node('div', undefined, 'habit-info');
  const title = node('div', undefined, 'habit-title');
  const streak = cachedLifetime(habit).current;
  title.append(button(habit.name, event => openTool('habit', event.currentTarget, habit.id),
    { className: 'habit-name', focus: `${habit.id}-name` }));
  if (streak) title.append(labeled(node('span', `Streak ${streak}`, 'streak'), `Current streak: ${streak} scheduled days`));
  info.append(title);
  const cue = habit.type === 'build' ? habit.cue : '';
  if (status === 'pending' && (cue || habit.rule)) info.append(node('p', cue || habit.rule, 'habit-cue'));
  const previous = selected === today && status === 'pending' ? recovery(habit, today) : null;
  if (previous) info.append(node('p', previous === 'missed' ? 'Previous result unmarked' :
    habit.type === 'build' ? 'Missed last time' : 'Slipped last time', 'recovery-cue'));
  row.append(info);
  if (status === 'future') return row;
  const actions = node('div', undefined, 'habit-actions');
  actions.append(...resultButtons(habit, selected, status));

  const menu = node('details', undefined, 'menu habit-menu');
  const trigger = labeled(node('summary', '⋯'), `Options for ${habit.name}`);
  const items = node('div', undefined, 'menu-items');
  items.append(button('Clear result', () => {
    menu.open = false;
    logResult(habit.id, selected, null);
  }, { disabled: status !== 'success' && status !== 'failure' }));
  if (habit.type === 'avoid' && habit.replacement) {
    items.append(button('Show alternative', () => {
      menu.open = false;
      openTool('alternative', trigger, habit.id);
    }));
  }
  items.append(button('Edit habit', () => { menu.open = false; openHabit(habit, trigger); }));
  menu.append(trigger, items);
  actions.append(menu);
  row.append(actions);
  return row;
}

function resultButtons(habit, day, status, clear = false) {
  const [success, failure] = resultLabels(habit.type);
  const options = [[`✓ ${success}`, SUCCESS, 'success'], [`× ${failure}`, FAILURE, 'failure']];
  return [
    ...options.map(([label, value, key]) => pressed(button(label, () => logResult(habit.id, day, value), {
      className: `result ${key}`, focus: `${habit.id}-${key}${clear ? '-editor' : ''}`,
    }), status === key)),
    ...(clear ? [button('Clear result', () => logResult(habit.id, day, null), { disabled: status !== 'success' && status !== 'failure' })] : []),
  ];
}

function logResult(id, day, value) {
  const before = session.data.habits.find(habit => habit.id === id)?.results[day] ?? null;
  if (before === value) return;
  persist(previous => store.save(previous, data => record(data, id, day, value, localDate())), {
    onSuccess: ({ raw }) => { recentAction = { raw, id, day, before }; },
  });
}

function undo() {
  if (!recentAction) return;
  const action = recentAction;
  persist(previous => store.undo(previous, action, localDate()), {
    onSuccess: () => { recentAction = null; },
  });
}

function dateSpan(start, end) {
  const format = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${format.format(calendarDate(start))} – ${shortDate.format(calendarDate(end))}`;
}

function offsetMonth(date, direction) {
  const value = calendarDate(date);
  value.setUTCMonth(value.getUTCMonth() + direction);
  const next = value.toISOString().split('T')[0];
  return isDate(next) ? next : null;
}

let overviewCache;
function renderProgress(habits) {
  const filterControl = $('habit-filter');
  filterControl.replaceChildren(new Option('All habits', ''), ...habits.map(habit =>
    new Option(habit.name + (isArchived(habit) ? ' (archived)' : ''), habit.id)));
  if (!habits.some(habit => habit.id === progressHabit)) progressHabit = '';
  filterControl.value = progressHabit;
  $('period').value = period;
  const scope = progressHabit ? habits.filter(habit => habit.id === progressHabit) : habits;
  const first = periodStart(period, today, scope);
  if (overviewCache?.habits !== habits || overviewCache?.today !== today ||
      overviewCache?.period !== period || overviewCache?.habit !== progressHabit) {
    overviewCache = { habits, today, period, habit: progressHabit,
      stats: periodStats(scope, first, today, today, period === 'lifetime'), observations: insights(scope, today) };
  }
  const { stats, observations } = overviewCache;
  function metric(label, value) {
    const item = node('div', undefined, 'metric');
    item.append(node('span', label, 'muted'), node('strong', value));
    return item;
  }
  $('overview').replaceChildren(
    metric('Consistency', stats.eligible ? `${stats.percent}% · ${stats.successful}/${stats.eligible}` : '— · 0/0'),
    metric('Successful', stats.successful), metric('Explicit failures', stats.failures),
    metric('Unmarked misses', stats.missed), metric('Perfect days', `${stats.perfect}/${stats.days}`),
  );
  renderMatrix(scope);
  renderMonth(scope);
  $('insights').hidden = !observations.length;
  $('observations').replaceChildren(...observations.map(value => node('li', value)));
}

function renderMatrix(habits) {
  const dates = dayWindow(monday, 7);
  $('current-week').textContent = dateSpan(monday, dates.filter(Boolean).at(-1));
  $('previous-week').disabled = !addDays(monday, -7);
  $('next-week').disabled = !addDays(monday, 7) || addDays(monday, 7) > weekStart(today);
  const table = labeled(node('table'), 'Weekly habit history');
  const header = table.createTHead().insertRow();
  for (const [index, name] of ['Habit', ...WEEKDAYS.map(day => day.slice(0, 2)), 'Result'].entries()) {
    const th = node('th', name, index > 0 && index <= 7 ? 'day-column' : '');
    th.scope = 'col';
    if (dates[index - 1] === today) th.classList.add('current-day');
    if (index > 0 && index <= 7) th.title = WEEKDAYS[index - 1];
    header.append(th);
  }
  const body = table.createTBody();
  for (const habit of habits) {
    const week = weeklyStats(habit, monday, today);
    if (week.days.every(({ status }) => status === 'inactive' || status === 'future')) continue;
    const row = body.insertRow();
    const label = node('th');
    label.scope = 'row';
    label.append(button(habit.name, event => openTool('habit', event.currentTarget, habit.id), { className: 'habit-name', focus: `matrix-${habit.id}` }));
    row.append(label);
    for (const { date, status } of week.days) {
      const td = row.insertCell();
      if (date === today) td.classList.add('current-day');
      const [symbol, meaning] = historyLabels[status];
      if (date) td.append(button(symbol, event => openTool('result', event.currentTarget, { id: habit.id, date }), {
        className: `history-cell ${status}`, label: `${habit.name}, ${shortDate.format(calendarDate(date))}: ${meaning}`,
        focus: `matrix-${habit.id}-${date}`,
      }));
    }
    row.insertCell().textContent = week.eligible ? `${week.successful}/${week.eligible}` : '—';
  }
  $('matrix').replaceChildren(body.rows.length ? table : node('p', 'No habits tracked this week.', 'muted'));
}

function renderMonth(habits) {
  $('current-month').textContent = monthFormat.format(calendarDate(month));
  $('previous-month').disabled = !offsetMonth(month, -1);
  $('next-month').disabled = !offsetMonth(month, 1) || offsetMonth(month, 1) > today;
  const cells = WEEKDAYS.map(day => node('span', day.slice(0, 2), 'calendar-heading'));
  for (let n = 0; n < weekday(ordinal(month)); n += 1) cells.push(node('span'));
  for (let date = month; date?.slice(0, 7) === month.slice(0, 7); date = addDays(date, 1)) {
    const day = date;
    const total = dayTotals(habits, day, today);
    const individual = progressHabit && habits[0] ? statusAt(habits[0], day, today) : null;
    const statuses = habits.map(habit => statusAt(habit, day, today));
    const state = individual || (day > today ? 'future' : total.perfect ? 'success' : total.success ? 'partial'
      : total.failure ? 'failure' : total.missed ? 'missed' : total.pending ? 'pending' :
        statuses.includes('rest') ? 'rest' : 'inactive');
    const [symbol, meaning] = historyLabels[state] ?? ['◐', 'Partly successful'];
    const indicator = !individual && total.scheduled && day <= today ? `${symbol} ${total.success}/${total.scheduled}` : symbol;
    const description = !individual && total.scheduled && day <= today
      ? `${meaning}, ${total.success} of ${total.scheduled} successful, ${total.failure} explicit failures, ${total.missed} unmarked, ${total.pending} pending`
      : meaning;
    const cell = button(undefined, event => openTool('calendar', event.currentTarget, day), {
      className: `calendar-cell ${state}${day === today ? ' current-day' : ''}`,
      label: `${fullDate.format(calendarDate(day))}: ${description}`, focus: `month-${day}`,
    });
    cell.append(node('span', day.slice(-2).replace(/^0/, '')), node('small', indicator));
    cells.push(cell);
  }
  $('month-grid').replaceChildren(...cells);
}

function openTool(name, trigger, value) {
  $('more').open = false;
  if (!$('tool-dialog').open) toolTrigger = trigger;
  tool = { name, value };
  showMessage('tool-message');
  renderTool();
  if (!$('tool-dialog').open) $('tool-dialog').showModal();
}

function management(archived) {
  const habits = session.data.habits.filter(habit => isArchived(habit) === archived);
  const list = node('ul', undefined, 'manage-list');
  for (const habit of habits) {
    const row = node('li');
    const routine = session.data.grouped;
    const siblings = routine ? habits.filter(item => item.routine === habit.routine) : habits;
    const index = siblings.indexOf(habit);
    const actions = node('div', undefined, 'controls');
    row.append(node('strong', habit.name), actions);
    if (archived) {
      actions.append(button('Restore', () => persist(snapshot => store.save(snapshot,
        data => restoreHabit(data, habit.id, localDate()))), { focus: `restore-${habit.id}` }),
      button('Delete permanently', event => confirmAction({
        title: 'Delete habit?',
        description: `“${habit.name}” and its results will be permanently deleted from this save.`,
        label: 'Delete habit', trigger: event.currentTarget,
        run: previous => store.save(previous, data => deleteHabit(data, habit.id)), success: 'Habit deleted.',
      }), { className: 'danger' }));
    } else {
      for (const direction of [-1, 1]) {
        const label = direction < 0 ? 'Move up' : 'Move down';
        actions.append(button(label, () => persist(snapshot => store.save(snapshot,
          data => moveHabit(data, habit.id, direction, routine))), {
          disabled: !siblings[index + direction], label: `${label} ${habit.name}`,
          focus: `move-${habit.id}-${direction}`,
        }));
      }
      actions.append(button('Edit', event => openHabit(habit, event.currentTarget), { focus: `edit-${habit.id}` }),
        button('Archive', () => archive(habit)));
    }
    if (routine) row.append(node('span', habit.routine, 'muted'));
    list.append(row);
  }
  return habits.length ? list : node('p', archived ? 'No archived habits.' : 'No active habits.', 'muted');
}

function archive(habit) {
  persist(previous => store.save(previous, data => archiveHabit(data, habit.id, localDate())), {
    success: 'Archived. Today’s schedule is preserved.',
  });
}

function renderStarters(content) {
  const form = node('form', undefined, 'starter-form');
  for (const category of ['Morning', 'Physical routine', 'Digital discipline', 'Personal discipline']) {
    const group = node('fieldset');
    group.append(node('legend', category));
    for (const starter of STARTERS.filter(item => item.category === category)) {
      const label = node('label', undefined, 'starter-option');
      const input = node('input');
      input.type = 'checkbox';
      input.value = starter.id;
      input.disabled = starterExists(session.data, starter);
      label.append(input, node('span', `${starter.type === 'avoid' ? 'Avoid ' : ''}${starter.name}`),
        node('small', input.disabled ? 'Added' : starter.routine, 'muted'));
      group.append(label);
    }
    form.append(group);
  }
  const save = node('button', 'Add selected habits', 'primary');
  save.type = 'submit';
  save.disabled = true;
  form.addEventListener('change', () => { save.disabled = !form.querySelector('input:checked'); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const ids = Array.from(form.querySelectorAll('input:checked'), input => input.value);
    if (!ids.length) return;
    persist(previous => store.save(previous, data => ids.reduce((current, id) => addStarter(current, id, localDate()), data)),
      { onSuccess: () => { $('tool-dialog').close(); setView('today'); } });
  });
  form.append(save);
  content.append(form);
}

function maskLabel(mask) {
  if (mask === EVERY_DAY) return 'Every day';
  if (mask === 31) return 'Weekdays';
  if (mask === 96) return 'Weekends';
  if (!mask) return 'Inactive';
  return WEEKDAYS.filter((_, i) => mask & (1 << i)).map(day => day.slice(0, 3)).join(', ');
}

function renderDetails(content, habit) {
  const stats = cachedLifetime(habit);
  const failures = Object.entries(habit.results).filter(([day, value]) => day <= today && value === FAILURE).length;
  const seven = periodStats([habit], periodStart('7', today, [habit]), today, today);
  const thirty = periodStats([habit], periodStart('30', today, [habit]), today, today);
  const list = node('dl', undefined, 'detail-stats');
  for (const [label, value] of [
    ['Type', typeName(habit.type)], ['Routine', habit.routine], ['Schedule', maskLabel(scheduleAt(habit, today))],
    ['Tracking since', shortDate.format(calendarDate(habit.start))],
    ['Current streak', stats.current], ['Best streak', stats.longest], ['Successful', stats.successful],
    ['Explicit failures', failures], ['Unmarked misses', stats.unsuccessful - failures],
    ['Last 7 days', ratio(seven)], ['Last 30 days', ratio(thirty)], ['Lifetime', ratio(stats)],
  ]) {
    const pair = node('div');
    pair.append(node('dt', label, 'muted'), node('dd', value));
    list.append(pair);
  }
  for (const [title, text] of [['Success rule', habit.rule], ['Action cue', habit.cue], ['Replacement action', habit.replacement]]) {
    if (text) content.append(node('h3', title), node('p', text));
  }
  if (recovery(habit, today) === 'recovered') content.append(node('p', 'Back on track.', 'muted'));
  const actions = node('div', undefined, 'controls');
  actions.append(button('View History', () => {
    progressHabit = habit.id;
    monday = weekStart(today);
    month = today.slice(0, 7) + '-01';
    $('tool-dialog').close();
    setView('progress');
    $('nav-progress').focus();
  }));
  if (!isArchived(habit)) actions.append(
    button('Edit Habit', event => openHabit(habit, event.currentTarget)),
    button('Move or reorder', event => openTool('manage', event.currentTarget)),
    button('Archive', () => archive(habit)),
  );
  else actions.append(button('Manage archive', event => openTool('archive', event.currentTarget)));
  content.append(list, actions);
}

function selectedSummary(habits, date) {
  const summary = dayTotals(habits, date, today);
  const day = calendarDate(date);
  const dateText = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(day);
  const rows = dailyRows(habits, date, today);
  const sections = [
    ['Completed', rows.filter(row => row.status === 'success')],
    ['Unsuccessful', rows.filter(row => row.status === 'failure')],
    [date === today ? 'Remaining' : 'Unmarked', rows.filter(row => row.status === 'pending' || row.status === 'missed')],
  ];
  const streaks = rows.map(({ habit }) => [habit.name, lifetimeStats(habit, date).current]).filter(([, count]) => count > 0);
  return [
    `DAILY DISCIPLINE — ${dateText.toUpperCase()}`, '',
    `Scheduled: ${summary.scheduled}`, `Successful: ${summary.success}`,
    `Unsuccessful: ${summary.failure}`, date === today ? `Pending: ${summary.pending}` : `Unmarked: ${summary.missed}`,
    `Completion: ${summary.percent === null ? '—' : `${summary.percent}%`}`,
    ...sections.flatMap(([heading, entries]) => entries.length ? ['', heading, ...entries.map(({ habit }) => `- ${habit.name}`)] : []),
    ...(streaks.length ? ['', 'Current streaks', ...streaks.map(([name, count]) => `- ${name}: ${count}`)] : []),
  ].join('\n');
}

async function copySummary(textarea) {
  try {
    await navigator.clipboard.writeText(textarea.value);
    showMessage('tool-message', 'Summary copied.');
  } catch {
    textarea.focus();
    textarea.select();
    const copied = document.execCommand('copy');
    showMessage('tool-message', copied ? 'Summary copied.' : 'Text selected. Use your device’s Copy command.');
  }
}

function renderTool() {
  if (!tool || !loaded()) return;
  const content = $('tool-content');
  const habits = session.data.habits;
  const { name, value } = tool;
  const date = name === 'result' ? value.date : name === 'calendar' || name === 'summary' ? value : null;
  const habit = habits.find(item => item.id === (name === 'result' ? value.id : value));
  $('backup').hidden = name !== 'backup';
  $('tool-title').textContent = titleByTool[name] ?? (name === 'calendar' ? shortDate.format(calendarDate(date))
    : name === 'alternative' ? 'Replacement action' : habit?.name ?? 'Habit');
  content.replaceChildren();
  switch (name) {
    case 'backup':
      renderBackup();
      break;
    case 'manage':
    case 'archive':
      content.append(management(name === 'archive'));
      break;
    case 'starters':
      renderStarters(content);
      break;
    case 'preferences': {
      const label = node('label', undefined, 'starter-option');
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.checked = session.data.grouped;
      checkbox.addEventListener('change', () => persist(previous =>
        store.save(previous, data => ({ ...data, grouped: checkbox.checked }))));
      label.append(checkbox, node('span', 'Group Today by routine'));
      content.append(label);
      break;
    }
    case 'habit':
      if (habit) renderDetails(content, habit);
      break;
    case 'alternative':
      if (habit) content.append(node('strong', habit.name), node('p', habit.replacement));
      break;
    case 'result': {
      if (!habit) break;
      const status = statusAt(habit, date, today);
      content.append(node('p', `${fullDate.format(calendarDate(date))} · ${historyLabels[status][1]}`));
      if (isScheduled(status)) {
        const controls = node('div', undefined, 'controls');
        controls.append(...resultButtons(habit, date, status, true));
        content.append(controls);
      }
      if (value.fromCalendar) {
        content.append(button('Back to date', event => openTool('calendar', event.currentTarget, date), { className: 'quiet' }));
      }
      break;
    }
    case 'calendar': {
      const scope = progressHabit ? habits.filter(item => item.id === progressHabit) : habits;
      const list = node('ul', undefined, 'manage-list');
      for (const item of scope) {
        const status = statusAt(item, date, date > today ? date : today);
        if (status === 'inactive' && !progressHabit) continue;
        const row = node('li');
        const meaning = date > today && isScheduled(status) ? 'Scheduled · Future' : historyLabels[status][1];
        row.append(node('strong', item.name), node('span', meaning, 'muted'));
        if (date <= today && isScheduled(status)) row.append(button('Edit result',
          event => openTool('result', event.currentTarget, { id: item.id, date, fromCalendar: true }),
          { label: `Edit result for ${item.name}` }));
        list.append(row);
      }
      content.append(list.children.length ? list : node('p', 'No tracked habits for this date.', 'muted'));
      content.append(button('Open date in Today', () => {
        $('tool-dialog').close();
        view = 'today';
        selectDay(date);
        $('nav-today').focus();
      }));
      break;
    }
    case 'summary': {
      const textarea = labeled(node('textarea'), 'Plain-text daily summary');
      textarea.readOnly = true;
      textarea.rows = 12;
      textarea.value = selectedSummary(habits, date);
      content.append(textarea, button('Copy Summary', () => copySummary(textarea), { className: 'primary' }));
      break;
    }
  }
  if ((name === 'result' || name === 'calendar') && recentAction) {
    content.append(button('Undo', undo, { className: 'quiet' }));
  }
}

function render() {
  const key = document.activeElement?.dataset.focus;
  const available = loaded();
  $('tracker').hidden = !available;
  $('add-habit').disabled = !available;
  $('nav-today').disabled = !available;
  $('nav-progress').disabled = !available || !session.data.habits.length;
  $('more').hidden = !available;
  $('recovery').hidden = !session || available;
  if (available) {
    const habits = session.data.habits;
    const empty = !habits.length;
    if (empty) view = 'today';
    $('empty').hidden = !empty;
    $('today-view').hidden = empty || view !== 'today';
    $('progress-view').hidden = empty || view !== 'progress';
    for (const section of ['today', 'progress']) {
      if (view === section) $('nav-' + section).setAttribute('aria-current', 'page');
      else $('nav-' + section).removeAttribute('aria-current');
    }
    if (!$('today-view').hidden) renderToday(habits);
    if (!$('progress-view').hidden) renderProgress(habits);
    if ($('tool-dialog').open) renderTool();
  } else if (session) {
    if ($('tool-dialog').open) $('tool-dialog').close();
    const needsDownload = rawDownloaded !== session.raw;
    $('recover-previous').disabled = session.newer || needsDownload || !session.rollback;
    $('recover-import').disabled = session.newer || needsDownload;
    $('recover-reset').disabled = session.newer || needsDownload;
  }
  if (key && !document.activeElement?.dataset.focus) focusAfterRender(key);
}

function updatePreview() {
  const type = $('habit-type').value;
  const schedule = $('schedule').value;
  const custom = schedule === 'custom';
  $('custom-days').hidden = !custom;
  $('cue-label').hidden = type !== 'build';
  $('replacement-label').hidden = type !== 'avoid';
  const mask = custom ? [...$('weekdays').querySelectorAll('input:checked')].reduce((sum, input) => sum + Number(input.value), 0) : Number(schedule);
  const name = $('habit-name').value.trim();
  $('habit-preview').textContent = `${name ? `${name} · ` : ''}${typeName(type)} · ${mask ? maskLabel(mask) : 'Choose days'} · ${$('routine').value}`;
}

$('routine').replaceChildren(...ROUTINES.map(name => new Option(name, name)));
$('period').replaceChildren(...PERIODS.map(([key, name]) => new Option(name, key)));
$('legend').replaceChildren(...Object.entries(historyLabels).map(([status, [symbol, meaning]]) => {
  const item = node('li');
  item.append(node('span', symbol, status), node('span', meaning));
  return item;
}));
$('nav-today').addEventListener('click', () => setView('today'));
$('nav-progress').addEventListener('click', () => setView('progress'));
$('first-habit').addEventListener('click', event => openHabit(null, event.currentTarget));
$('empty-import').addEventListener('click', event => chooseBackup(event.currentTarget));
$('habit-form').addEventListener('input', updatePreview);
$('undo').addEventListener('click', undo);
$('daily-copy').addEventListener('click', event => openTool('summary', event.currentTarget, selected));
$('tool-dialog').addEventListener('close', () => {
  tool = null;
  if (document.activeElement !== $('nav-progress') && document.activeElement !== $('nav-today')) focusTrigger(toolTrigger);
});
for (const control of document.querySelectorAll('[data-tool]')) {
  control.addEventListener('click', event => openTool(control.dataset.tool,
    control.closest('#more')?.querySelector('summary') ?? event.currentTarget));
}
document.addEventListener('click', event => {
  for (const menu of document.querySelectorAll('.menu[open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const openedMenu = document.activeElement?.closest('.menu[open]');
  if (openedMenu) {
    openedMenu.open = false;
    openedMenu.querySelector('summary').focus();
  }
});
$('previous-day').addEventListener('click', () => selectDay(addDays(selected, -1)));
$('next-day').addEventListener('click', () => selectDay(addDays(selected, 1)));
$('today').addEventListener('click', () => selectDay(today));
$('date-picker').addEventListener('change', event => selectDay(event.target.value));
$('date-picker').addEventListener('click', event => {
  try { event.target.showPicker?.(); } catch { /* Native input remains available. */ }
});
$('period').addEventListener('change', event => { period = event.target.value; render(); });
$('habit-filter').addEventListener('change', event => { progressHabit = event.target.value; render(); });
for (const [name, delta] of [['previous', -1], ['current', 0], ['next', 1]]) {
  $(name + '-week').addEventListener('click', () => {
    monday = delta ? addDays(monday, delta * 7) : weekStart(today);
    render();
  });
  $(name + '-month').addEventListener('click', () => {
    month = delta ? offsetMonth(month, delta) : today.slice(0, 7) + '-01';
    render();
  });
}
load();
refreshClock();
if (session?.data && session.raw) {
  const initial = JSON.parse(session.raw);
  if (initial.data.version === 1 || initial.rollback?.version === 1) {
    persist(previous => store.migrate(previous), {
      errorPrefix: 'The original save could not be upgraded. ',
    });
  }
}
