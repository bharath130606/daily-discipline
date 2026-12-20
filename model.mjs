import { addDays, isDate, ordinal, weekday } from './calendar.mjs';

export const APP_ID = 'daily-discipline';
export const SCHEMA = 2;
export const EVERY_DAY = 127;
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const ROUTINES = ['Morning', 'Daytime', 'Evening', 'Anytime'];
const defaultDetails = { routine: 'Anytime', cue: '', replacement: '' };
export const SUCCESS = 1;
export const FAILURE = -1;

export const STARTERS = [
  ['wake', 'Wake up before 6 AM', 'build'],
  ['exercise', 'Exercise', 'build'],
  ['water', 'Drink sufficient water', 'build'],
  ['sleep', 'Sleep before 11 PM', 'build'],
  ['desk', 'Keep my desk clean', 'build'],
  ['reels', 'Instagram Reels', 'avoid'],
  ['junk-food', 'Junk food', 'avoid'],
  ['youtube', 'Unnecessary YouTube', 'avoid'],
  ['scrolling', 'Late-night scrolling', 'avoid'],
  ['bed', 'Make the bed', 'build'],
  ['walk', 'Take a walk', 'build'],
  ['stretch', 'Stretch', 'build'],
  ['phone', 'Phone use immediately after waking', 'avoid'],
  ['prepare', 'Prepare tomorrow’s essentials', 'build'],
].map(([key, name, type]) => {
  const category = ['wake', 'water', 'bed'].includes(key) ? 'Morning'
    : ['exercise', 'walk', 'stretch'].includes(key) ? 'Physical routine'
    : ['reels', 'youtube', 'scrolling', 'phone'].includes(key) ? 'Digital discipline'
    : 'Personal discipline';
  const routine = category === 'Morning' ? 'Morning' : category === 'Physical routine' ? 'Daytime'
    : ['sleep', 'prepare', 'scrolling'].includes(key) ? 'Evening' : 'Anytime';
  return { id: `starter-${key}`, name, type, category, routine };
});

export function emptyData() {
  return { app: APP_ID, version: SCHEMA, habits: [], lastExport: null, grouped: true };
}

export function resultLabels(type) {
  return type === 'build' ? ['Done', 'Missed'] : ['Avoided', 'Slipped'];
}

export function isMask(value) {
  return Number.isInteger(value) && value >= 1 && value <= EVERY_DAY;
}

function habitFields({ name, rule = '', mask = EVERY_DAY, routine = 'Anytime', cue = '', replacement = '' }) {
  if (typeof name !== 'string' || !name.trim() || name.length > 100) {
    throw new Error('Enter a habit name between 1 and 100 characters.');
  }
  if (typeof rule !== 'string' || rule.length > 250) {
    throw new Error('Use at most 250 characters for the success rule.');
  }
  if (!isMask(mask)) throw new Error('Select at least one weekday.');
  if (!ROUTINES.includes(routine)) throw new Error('Choose a routine group.');
  if ([cue, replacement].some(text => typeof text !== 'string' || text.length > 250)) {
    throw new Error('Use at most 250 characters for each action cue or replacement.');
  }
  return { name: name.trim(), rule: rule.trim(), routine, cue: cue.trim(), replacement: replacement.trim() };
}

function assertDate(date) {
  if (!isDate(date)) throw new Error('Use a valid calendar date.');
}

function isId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id);
}

function knownHabit(data, id) {
  const habit = data.habits.find(item => item.id === id);
  if (!habit) throw new Error('This habit is no longer in this save.');
  return habit;
}

function withHabit(data, habit) {
  return { ...data, habits: data.habits.map(item => item.id === habit.id ? habit : item) };
}

export function addHabit(data, fields, today, makeId = () => crypto.randomUUID()) {
  assertDate(today);
  const { type, mask = EVERY_DAY } = fields;
  const details = habitFields(fields);
  if (type !== 'build' && type !== 'avoid') throw new Error('Choose Build or Avoid.');
  const id = makeId();
  if (!isId(id) || data.habits.some(habit => habit.id === id)) {
    throw new Error('This habit already exists or its identifier is invalid.');
  }
  const habit = {
    id, ...details, type, created: today, start: today,
    schedules: [[today, mask]], activity: [[today, true]], results: {},
  };
  return { ...data, habits: [...data.habits, habit] };
}

export function starterExists(data, starter) {
  const name = starter.name.toLowerCase();
  return data.habits.some(habit => habit.id === starter.id || habit.name.toLowerCase() === name);
}

export function addStarter(data, id, today) {
  const starter = STARTERS.find(item => item.id === id);
  if (!starter || starterExists(data, starter)) throw new Error('This example is already in your habits or unavailable.');
  return addHabit(data, starter, today, () => id);
}

function indexAt(timeline, day) {
  let low = 0;
  let high = timeline.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (timeline[middle][0] <= day) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export function scheduleAt(habit, day) {
  return habit.schedules[indexAt(habit.schedules, day)]?.[1];
}

export function activeAt(habit, day) {
  return day >= habit.start && habit.activity[indexAt(habit.activity, day)]?.[1] === true;
}

export function isArchived(habit) {
  return !habit.activity.at(-1)[1];
}

function assertPreservesResults(habit, revised, from) {
  // Clock or timezone changes can make results already saved on a later date visible as future.
  if (Object.keys(habit.results).some(day => day >= from && !isOpportunity(revised, day))) {
    throw new Error('This change would invalidate a saved result on a later date. Check your device date.');
  }
}

export function editHabit(data, id, fields, today) {
  assertDate(today);
  const habit = knownHabit(data, id);
  const { mask } = fields;
  if (!isMask(mask)) throw new Error('Select at least one weekday.');
  const details = habitFields({ routine: habit.routine, cue: habit.cue, replacement: habit.replacement, ...fields });
  const schedules = habit.schedules;
  if (mask === schedules.at(-1)[1]) return withHabit(data, { ...habit, ...details });
  const next = addDays(today, 1);
  if (!next || today < habit.created || next < schedules.at(-1)[0]) {
    throw new Error('Check your device date before changing the schedule.');
  }
  const updated = schedules.filter(([day]) => day < next);
  if (updated.at(-1)?.[1] !== mask) updated.push([next, mask]);
  const revised = { ...habit, ...details, schedules: updated };
  assertPreservesResults(habit, revised, next);
  return withHabit(data, revised);
}

export function moveHabit(data, id, direction, withinRoutine = false) {
  const habit = knownHabit(data, id);
  if (isArchived(habit) || (direction !== -1 && direction !== 1)) return data;
  const habits = [...data.habits];
  const from = habits.indexOf(habit);
  let to = from + direction;
  while (habits[to] && (isArchived(habits[to]) || (withinRoutine && habits[to].routine !== habit.routine))) {
    to += direction;
  }
  if (!habits[to]) return data;
  [habits[from], habits[to]] = [habits[to], habits[from]];
  return { ...data, habits };
}

export function archiveHabit(data, id, today) {
  assertDate(today);
  const habit = knownHabit(data, id);
  if (isArchived(habit)) return data;
  const next = addDays(today, 1);
  if (!next || today < habit.activity.at(-1)[0]) {
    throw new Error('Check your device date before archiving this habit.');
  }
  const revised = { ...habit, activity: [...habit.activity, [next, false]] };
  assertPreservesResults(habit, revised, next);
  return withHabit(data, revised);
}

export function restoreHabit(data, id, today) {
  assertDate(today);
  const habit = knownHabit(data, id);
  if (!isArchived(habit)) return data;
  if (today < habit.activity.at(-2)[0]) {
    throw new Error('Check your device date before restoring this habit.');
  }
  const activity = today > habit.activity.at(-1)[0]
    ? [...habit.activity, [today, true]] : habit.activity.slice(0, -1);
  return withHabit(data, { ...habit, activity });
}

export function deleteHabit(data, id) {
  knownHabit(data, id);
  return { ...data, habits: data.habits.filter(habit => habit.id !== id) };
}

function isOpportunity(habit, day) {
  return activeAt(habit, day) && Boolean(scheduleAt(habit, day) & (1 << weekday(ordinal(day))));
}

export function statusAt(habit, day, today) {
  if (!day || day > today) return 'future';
  if (!activeAt(habit, day)) return 'inactive';
  if (!isOpportunity(habit, day)) return 'rest';
  if (habit.results[day] === SUCCESS) return 'success';
  if (habit.results[day] === FAILURE) return 'failure';
  return day === today ? 'pending' : 'missed';
}

export function record(data, id, day, value, today) {
  assertDate(day);
  assertDate(today);
  if (value !== null && value !== SUCCESS && value !== FAILURE) throw new Error('Invalid result.');
  const habit = knownHabit(data, id);
  if (day > today || !isOpportunity(habit, day)) {
    throw new Error('Results can only be recorded on scheduled dates through today.');
  }
  if ((habit.results[day] ?? null) === value) return data;
  const results = { ...habit.results };
  if (value === null) delete results[day];
  else results[day] = value;
  return withHabit(data, { ...habit, results });
}

export function percentage(successful, eligible) {
  return eligible ? Math.round(successful / eligible * 100) : null;
}

export function dailySummary(habits, day, today) {
  const counts = { success: 0, failure: 0, pending: 0, missed: 0, scheduled: 0 };
  for (const habit of habits) {
    const status = statusAt(habit, day, today);
    if (Object.hasOwn(counts, status)) {
      counts[status] += 1;
      counts.scheduled += 1;
    } else if (status === 'future' && isOpportunity(habit, day)) {
      counts.scheduled += 1;
    }
  }
  return { ...counts, percent: percentage(counts.success, counts.scheduled) };
}

export function weeklyStats(habit, monday, today) {
  let successful = 0;
  let eligible = 0;
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(monday, index);
    const status = statusAt(habit, date, today);
    if (status === 'success') successful += 1;
    if (status === 'success' || status === 'failure' || status === 'missed') eligible += 1;
    return { date, status };
  });
  return { days, successful, eligible, percent: percentage(successful, eligible) };
}

export function combinedStats(stats) {
  let successful = 0;
  let eligible = 0;
  for (const week of stats) {
    successful += week.successful;
    eligible += week.eligible;
  }
  return { successful, eligible, percent: percentage(successful, eligible) };
}

const weekdaysPerMask = Array.from({ length: EVERY_DAY + 1 }, (_, mask) => (
  WEEKDAYS.reduce((total, _, index) => total + ((mask >> index) & 1), 0)
));

function opportunities(first, last, mask) {
  if (first > last) return 0;
  const length = last - first + 1;
  let count = Math.floor(length / 7) * weekdaysPerMask[mask];
  for (let offset = 0; offset < length % 7; offset += 1) {
    count += (mask >> weekday(first + offset)) & 1;
  }
  return count;
}

export function lifetimeStats(habit, today) {
  const successes = Object.keys(habit.results)
    .filter(day => day <= today && habit.results[day] === SUCCESS).sort().map(ordinal);
  const cutoff = ordinal(today) - (habit.results[today] === undefined ? 1 : 0);
  let successful = 0;
  let eligible = 0;
  let current = 0;
  let longest = 0;
  let resultIndex = 0;

  // Each active interval gets its own opportunity counter. Schedule changes within it
  // preserve the counter, and whole weeks are counted without walking unmarked days.
  for (let i = 0; i < habit.activity.length; i += 2) {
    const firstDate = habit.activity[i][0] < habit.start ? habit.start : habit.activity[i][0];
    const endDate = habit.activity[i + 1]?.[0];
    const first = ordinal(firstDate);
    const last = Math.min(cutoff, endDate ? ordinal(endDate) - 1 : cutoff);
    if (first > cutoff) break;
    if (first > last) continue;
    let periodCount = 0;
    let previousSuccess = 0;
    let run = 0;
    for (let j = indexAt(habit.schedules, firstDate); j < habit.schedules.length; j += 1) {
      const [scheduleDate, mask] = habit.schedules[j];
      const segmentStart = Math.max(first, ordinal(scheduleDate));
      if (segmentStart > last) break;
      const following = habit.schedules[j + 1]?.[0];
      const segmentEnd = Math.min(last, following ? ordinal(following) - 1 : last);
      while (resultIndex < successes.length) {
        const day = successes[resultIndex];
        if (day > segmentEnd) break;
        resultIndex += 1;
        if (day < segmentStart) continue;
        const position = periodCount + opportunities(segmentStart, day, mask);
        run = position === previousSuccess + 1 ? run + 1 : 1;
        previousSuccess = position;
        successful += 1;
        longest = Math.max(longest, run);
      }
      periodCount += opportunities(segmentStart, segmentEnd, mask);
    }
    eligible += periodCount;
    if ((!endDate || today < endDate) && previousSuccess === periodCount) current = run;
  }
  return { successful, unsuccessful: eligible - successful, eligible, current, longest,
    percent: percentage(successful, eligible) };
}

function exactObject(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) {
    throw new Error('The save has an invalid structure.');
  }
}

function validateTimeline(timeline, origin, validValue, initialValue) {
  if (!Array.isArray(timeline) || !timeline.length) throw new Error('A habit has invalid history.');
  let previous;
  for (const entry of timeline) {
    if (!Array.isArray(entry) || entry.length !== 2 || !isDate(entry[0]) || !validValue(entry[1])
      || (previous ? entry[0] <= previous[0] || entry[1] === previous[1] : entry[0] !== origin)
      || (!previous && initialValue !== undefined && entry[1] !== initialValue)) {
      throw new Error('A habit has invalid history.');
    }
    previous = entry;
  }
}

export function validTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    || !isDate(value.slice(0, 10))) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

export function validateData(data) {
  const legacy = data?.version === 1;
  exactObject(data, ['app', 'version', 'habits', 'lastExport', ...(legacy ? [] : ['grouped'])]);
  if (data.app !== APP_ID || (!legacy && data.version !== SCHEMA)) {
    throw new Error('Unrecognized application or schema version.');
  }
  if (!legacy && typeof data.grouped !== 'boolean') throw new Error('Invalid routine preference.');
  if (!Array.isArray(data.habits) || (data.lastExport !== null && !validTimestamp(data.lastExport))) {
    throw new Error('The save has invalid habits or backup information.');
  }
  const ids = new Set();
  for (const habit of data.habits) {
    exactObject(habit, ['id', 'name', 'rule', 'type', 'created', 'start', 'schedules', 'activity', 'results', ...(legacy ? [] : Object.keys(defaultDetails))]);
    if (!isId(habit.id) || ids.has(habit.id)) throw new Error('The save contains an invalid or duplicate habit ID.');
    ids.add(habit.id);
    if (habit.type !== 'build' && habit.type !== 'avoid') throw new Error('A habit has an invalid type.');
    if (typeof habit.rule !== 'string') throw new Error('A habit has an invalid success rule.');
    habitFields({ ...habit, mask: EVERY_DAY });
    assertDate(habit.created);
    assertDate(habit.start);
    if (habit.start < habit.created) throw new Error('A habit starts before it was created.');
    validateTimeline(habit.schedules, habit.created, isMask);
    validateTimeline(habit.activity, habit.created, value => typeof value === 'boolean', true);
    if (!habit.results || typeof habit.results !== 'object' || Array.isArray(habit.results)) {
      throw new Error('A habit has malformed results.');
    }
    for (const [day, result] of Object.entries(habit.results)) {
      if (!isDate(day) || (result !== SUCCESS && result !== FAILURE) || !isOpportunity(habit, day)) {
        throw new Error('A habit has an invalid date, result, or result outside its schedule.');
      }
    }
  }
  return data;
}

export function migrateData(data) {
  validateData(data);
  if (data.version === SCHEMA) return data;
  return validateData({
    ...data, version: SCHEMA, grouped: true,
    habits: data.habits.map(habit => ({ ...habit, ...defaultDetails })),
  });
}
