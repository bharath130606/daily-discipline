import {
  FIRST_DATE, LAST_DATE, addDays, calendarDate, isDate, localDate, untilMidnight, weekStart,
} from './calendar.mjs';
import {
  EVERY_DAY, FAILURE, STARTERS, SUCCESS, WEEKDAYS, activeAt, addHabit, addStarter,
  archiveHabit, combinedStats, dailySummary, deleteHabit, editHabit, emptyData, isArchived,
  lifetimeStats, moveHabit, record, restoreHabit, resultLabels, starterExists, statusAt, weeklyStats,
} from './model.mjs';
import { SAVE_KEY, createStore, makeBackup, readBackup, resultCount, withSaveLock } from './persistence.mjs';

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
const legendLabels = { ...historyLabels, missed: ['!', 'Missed'] };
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
    if (session?.raw !== latest.raw) rawDownloaded = undefined;
    session = latest;
    showMessage('storage-message', loaded() ? '' : 'The saved data could not be read safely.');
  } catch (error) {
    session = undefined;
    showMessage('storage-message', error.message);
  }
  render();
}

function ratio({ successful, eligible, percent }) {
  return eligible ? `${successful}/${eligible} · ${percent}%` : '—';
}

function summaryItem(label, value, className) {
  const item = node('div', undefined, className);
  item.append(node('dt', label), node('dd', value));
  return item;
}

function renderDaily(habits) {
  setDate('selected-date', selected);
  $('date-picker').value = selected;
  $('previous-day').disabled = selected === FIRST_DATE;
  $('next-day').disabled = selected === LAST_DATE;
  $('today').disabled = selected === today;
  const totals = dailySummary(habits, selected, today);
  $('daily-summary').hidden = !totals.scheduled;
  $('daily-summary').replaceChildren(...(totals.scheduled ? [
    summaryItem('Scheduled', totals.scheduled),
    summaryItem('Successes', totals.success),
    summaryItem('Explicit failures', totals.failure),
    summaryItem(selected < today ? 'Missed, unmarked' : 'Pending', totals.missed + totals.pending),
    summaryItem('Completion', `${totals.percent}%`),
  ] : []));
  showMessage('daily-empty', selected > today ? (totals.scheduled
    ? 'Recording opens on this date.' : 'No habits are scheduled for this future date.')
    : totals.scheduled ? '' : 'No habits scheduled for this date.');
}

function renderWeek(weeks) {
  const current = weekStart(today);
  const end = addDays(monday, 6) ?? LAST_DATE;
  $('week-range').textContent = shortDate.formatRange(calendarDate(monday), calendarDate(end));
  $('previous-week').disabled = !addDays(monday, -7);
  $('next-week').disabled = monday >= current;
  $('current-week').disabled = monday === current;
  $('combined').textContent = ratio(combinedStats(weeks));
}

function renderLegend() {
  for (const [status, [symbol, label]] of Object.entries(legendLabels)) {
    const item = node('li');
    const marker = node('span', symbol, `marker ${status}`);
    marker.setAttribute('aria-hidden', 'true');
    item.append(marker, node('span', label));
    $('legend').append(item);
  }
}

function renderHistory(habit, week) {
  const history = node('ul', undefined, 'history');
  history.setAttribute('aria-label', `Weekly history for ${habit.name}`);
  for (let index = 0; index < week.days.length; index += 1) {
    const { date, status } = week.days[index];
    const [symbol, label] = historyLabels[status];
    const day = node('li', undefined, 'history-day');
    day.title = date ? `${fullDate.format(calendarDate(date))} · ${label}` : label;
    const dayLabel = node('span', WEEKDAYS[index].slice(0, 3), 'history-label');
    const marker = node('span', symbol, `marker ${status}`);
    dayLabel.setAttribute('aria-hidden', 'true');
    marker.setAttribute('aria-hidden', 'true');
    day.append(dayLabel, marker, node('span', day.title, 'sr-only'));
    history.append(day);
  }
  return history;
}

function cachedLifetime(habit) {
  const cached = lifetimeCache.get(habit);
  if (cached?.today === today) return cached.stats;
  const stats = lifetimeStats(habit, today);
  lifetimeCache.set(habit, { today, stats });
  return stats;
}

function renderHabit(habit, week, detailsOpen) {
  const item = node('li', undefined, 'habit');
  const title = node('div', undefined, 'habit-title');
  title.append(node('h3', habit.name), node('p', typeName(habit.type), 'muted'));
  if (habit.rule) title.append(node('p', habit.rule, 'rule'));

  const controls = node('div', undefined, 'record');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', `Record ${habit.name}`);
  const status = statusAt(habit, selected, today);
  const [positive, negative] = resultLabels(habit.type);
  const dailyLabel = {
    success: positive, failure: `Marked ${negative.toLowerCase()}`,
    missed: 'Missed · unmarked', pending: 'Pending', rest: 'Rest day',
    inactive: selected < habit.start ? 'Before tracking started' : 'Inactive', future: 'Future date',
  }[status];
  controls.append(node('p', dailyLabel, `record-status ${status}`));

  if (['success', 'failure', 'missed', 'pending'].includes(status)) {
    const actions = node('div', undefined, 'controls');
    const date = selected;
    const mark = value => persist(previous => store.save(
      previous, data => record(data, habit.id, date, value, localDate()),
    ));
    for (const [label, value, state] of [[positive, SUCCESS, 'success'], [negative, FAILURE, 'failure']]) {
      const action = button(label, () => mark(value), {
        className: `mark ${state}`, label: `${label} for ${habit.name}`, focus: `${habit.id}-${state}`,
      });
      action.setAttribute('aria-pressed', String(status === state));
      actions.append(action);
    }
    if (status === 'success' || status === 'failure') {
      actions.append(button('Clear', () => mark(null), { label: `Clear result for ${habit.name}`, focus: `${habit.id}-clear` }));
    }
    controls.append(actions);
  }

  const weekly = node('div', undefined, 'habit-week');
  weekly.append(renderHistory(habit, week));
  const stats = cachedLifetime(habit);
  const details = node('details', undefined, 'habit-stats');
  details.dataset.habit = habit.id;
  details.open = detailsOpen.has(habit.id);
  const summary = node('summary', `Streak ${stats.current} · Best ${stats.longest}`);
  summary.dataset.focus = `${habit.id}-stats`;
  const counts = node('dl', undefined, 'lifetime');
  counts.append(
    summaryItem('Successful days', stats.successful),
    summaryItem('Unsuccessful scheduled days', stats.unsuccessful),
    summaryItem('Lifetime consistency', ratio(stats)),
  );
  details.append(summary, counts);
  const statsLine = node('p', `Weekly consistency ${ratio(week)}`, 'weekly-consistency');
  weekly.append(statsLine, details);
  item.append(title, controls, weekly);
  return item;
}

function renderTracker() {
  const { habits } = session.data;
  const weeks = habits.map(habit => weeklyStats(habit, monday, today));
  renderDaily(habits);
  renderWeek(weeks);
  const detailsOpen = new Set(Array.from($('habits').querySelectorAll('details[open]'), element => element.dataset.habit));
  const rows = [];
  for (let i = 0; i < habits.length; i += 1) {
    const habit = habits[i];
    const week = weeks[i];
    if (!isArchived(habit) || activeAt(habit, selected) || week.days.some(day => day.date && activeAt(habit, day.date))) {
      rows.push(renderHabit(habit, week, detailsOpen));
    }
  }
  $('habits').replaceChildren(...rows);
  showMessage('habits-empty', rows.length ? '' : habits.length
    ? 'No habits in this view. Archived habits can be restored below.'
    : 'Add your first habit, or choose a starter habit under Manage habits.');
}

function changeHabit(update) {
  return persist(previous => store.save(previous, data => update(data, localDate())));
}

function renderManagement() {
  const active = session.data.habits.filter(habit => !isArchived(habit));
  const archived = session.data.habits.filter(isArchived);
  const activeRows = active.map((habit, index) => {
    const item = node('li');
    const name = node('span', habit.name);
    const group = node('div', undefined, 'controls');
    for (const [label, key, handler, disabled] of [
      ['Edit', 'edit', event => openHabit(habit, event.currentTarget)],
      ['Move up', 'up', () => changeHabit(data => moveHabit(data, habit.id, -1)), index === 0],
      ['Move down', 'down', () => changeHabit(data => moveHabit(data, habit.id, 1)), index === active.length - 1],
      ['Archive', 'archive', () => changeHabit((data, date) => archiveHabit(data, habit.id, date))],
    ]) {
      group.append(button(label, handler, { label: `${label} ${habit.name}`, disabled, focus: `${habit.id}-${key}` }));
    }
    item.append(name, group);
    return item;
  });
  const archivedRows = archived.map(habit => {
    const item = node('li');
    const group = node('div', undefined, 'controls');
    group.append(
      button('Restore', () => changeHabit((data, date) => restoreHabit(data, habit.id, date)), {
        label: `Restore ${habit.name}`, focus: `${habit.id}-restore`,
      }),
      button('Delete permanently', event => confirmAction({
        title: 'Delete habit?',
        description: `“${habit.name}” and all its results will be permanently deleted from the current save. Export a backup first if you want to keep them.`,
        label: 'Delete habit', trigger: event.currentTarget,
        run: previous => store.save(previous, data => deleteHabit(data, habit.id)),
        success: 'Habit deleted.',
      }), { className: 'danger', label: `Delete permanently ${habit.name}`, focus: `${habit.id}-delete` }),
    );
    item.append(node('span', habit.name), group);
    return item;
  });
  $('active-habits').replaceChildren(...(activeRows.length ? activeRows : [node('li', 'No active habits.', 'muted')]));
  $('archived-habits').replaceChildren(...(archivedRows.length ? archivedRows : [node('li', 'No archived habits.', 'muted')]));
  $('archive-count').textContent = archived.length ? `(${archived.length})` : '';
  $('starters').replaceChildren(...STARTERS.map(starter => {
    const item = node('li');
    const alreadyAdded = starterExists(session.data, starter);
    item.append(node('span', `${starter.name} · ${typeName(starter.type)}`),
      button(alreadyAdded ? 'Added' : 'Add', () => changeHabit((data, date) => addStarter(data, starter.id, date)), {
        disabled: alreadyAdded, label: `${alreadyAdded ? 'Added' : 'Add'} starter ${starter.name}`,
        focus: starter.id,
      }));
    return item;
  }));
}

function renderBackup() {
  const { data, raw, rollback } = session;
  $('last-export').textContent = data.lastExport ? timestamp.format(new Date(data.lastExport)) : 'Never';
  const bytes = raw === null ? 0 : 2 * (raw.length + SAVE_KEY.length);
  $('storage-size').textContent = bytes < 1024 ? `${bytes} B` : `${sizes.format(bytes / 1024)} KiB`;
  $('restore-save').disabled = !rollback;
}

function render() {
  const focused = document.activeElement?.dataset.focus;
  setDate('current-date', today);
  $('tracker').hidden = !loaded();
  $('add-habit').disabled = !loaded();
  $('recovery').hidden = !session || loaded();
  if (loaded()) {
    renderTracker();
    renderManagement();
    renderBackup();
  } else if (session) {
    const needsDownload = rawDownloaded !== session.raw;
    $('recover-previous').disabled = needsDownload || !session.rollback;
    $('recover-import').disabled = needsDownload;
    $('recover-reset').disabled = needsDownload;
  }
  if (focused && !document.activeElement?.dataset.focus && !focusAfterRender(focused)) {
    if (focused.endsWith('-archive') || focused.endsWith('-delete')) $('archive').querySelector('summary').focus();
    else if (focused.endsWith('-restore') || focused.endsWith('-up') || focused.endsWith('-down')) {
      $('manage').querySelector('summary').focus();
    } else if (focused.startsWith('starter-')) $('starter-details').querySelector('summary').focus();
  }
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
    today = next;
    render();
  }
  clearTimeout(midnightTimer);
  midnightTimer = setTimeout(refreshClock, untilMidnight(now) + 25);
}

function selectDay(date) {
  if (!isDate(date)) {
    $('date-picker').value = selected;
    return;
  }
  selected = date;
  const week = weekStart(date);
  const current = weekStart(today);
  monday = week > current ? current : week;
  renderTracker();
}

function selectWeek(week) {
  if (week && week <= weekStart(today)) {
    monday = week;
    renderTracker();
  }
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
  try {
    const saved = await withSaveLock(navigator.locks, () => action(previous));
    session = saved;
    rawDownloaded = undefined;
    if (onSuccess) onSuccess();
    showMessage('storage-message');
    showMessage('message', success);
    refreshClock();
    render();
  } catch (error) {
    if (error.code === 'stale' || error.code === 'unverified') load();
    showMessage(errorId, errorPrefix + error.message);
    if (errorId === 'message') $(errorId).scrollIntoView({ block: 'nearest' });
  } finally {
    writing = false;
  }
}

function focusTrigger(trigger) {
  if (trigger?.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
  else if (trigger?.dataset.focus && focusAfterRender(trigger.dataset.focus)) return;
  else if (trigger?.closest('#archive')) $('archive').querySelector('summary').focus({ preventScroll: true });
  else if (trigger?.closest('#manage')) $('manage').querySelector('summary').focus({ preventScroll: true });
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
  const help = habit ? 'Habit type stays fixed to preserve the meaning of past results.'
    : 'Build something you want to do, or Avoid something you want to skip.';
  $('habit-type-help').textContent = help;
  $('habit-type').setAttribute('aria-describedby', 'habit-type-help');
  const mask = habit?.schedules.at(-1)[1] ?? EVERY_DAY;
  for (const input of $('weekdays').querySelectorAll('input')) input.checked = Boolean(mask & Number(input.value));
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
    showMessage('message', `Import failed. ${error.message}`);
    $('message').scrollIntoView({ block: 'nearest' });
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
  const fields = { name: $('habit-name').value, rule: $('success-rule').value, type: $('habit-type').value, mask };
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

$('previous-day').addEventListener('click', () => selectDay(addDays(selected, -1)));
$('next-day').addEventListener('click', () => selectDay(addDays(selected, 1)));
$('today').addEventListener('click', () => selectDay(today));
$('date-picker').addEventListener('change', event => selectDay(event.target.value));
$('previous-week').addEventListener('click', () => selectWeek(addDays(monday, -7)));
$('next-week').addEventListener('click', () => selectWeek(addDays(monday, 7)));
$('current-week').addEventListener('click', () => selectWeek(weekStart(today)));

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

renderLegend();
load();
refreshClock();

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
