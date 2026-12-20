import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, calendarDate, weekStart } from '../calendar.mjs';
import {
  EVERY_DAY, FAILURE, STARTERS, SUCCESS, activeAt, addHabit, addStarter, archiveHabit,
  combinedStats, dailySummary, deleteHabit, editHabit, emptyData, isArchived, lifetimeStats,
  moveHabit, record, restoreHabit, resultLabels, scheduleAt, statusAt, validateData, weeklyStats,
} from '../model.mjs';

const MON = '2026-12-14';
const TUE = '2026-12-15';
const WED = '2026-12-16';
const THU = '2026-12-17';
const FRI = '2026-12-18';
const SAT = '2026-12-19';
const SUN = '2026-12-20';
const NEXT_MON = '2026-12-21';
const NEXT_TUE = '2026-12-22';
const WEEKDAYS = 31;

function add(data = emptyData(), { day = MON, id = 'first', ...fields } = {}) {
  return addHabit(data, { name: 'Exercise', type: 'build', ...fields }, day, () => id);
}

function mark(data, date, value = SUCCESS, today = date) {
  return record(data, 'first', date, value, today);
}

function stats(data, date) {
  return lifetimeStats(data.habits[0], date);
}

function streaks(data, date, current, longest) {
  const actual = stats(data, date);
  assert.equal(actual.current, current, 'current streak');
  assert.equal(actual.longest, longest, 'longest streak');
}

test('Build and Avoid habits have stable types, local start dates and shared result semantics', () => {
  const data = add(add(), { id: 'second', day: FRI, name: 'Reels', type: 'avoid', rule: '  No reels  ' });
  assert.deepEqual(data.habits.map(({ id, type, created, start }) => [id, type, created, start]), [
    ['first', 'build', MON, MON], ['second', 'avoid', FRI, FRI],
  ]);
  assert.equal(data.habits[1].rule, 'No reels');
  assert.deepEqual(resultLabels('build'), ['Done', 'Missed']);
  assert.deepEqual(resultLabels('avoid'), ['Avoided', 'Slipped']);
  assert.deepEqual(data.habits[0].schedules, [[MON, EVERY_DAY]]);
});

test('name, rule, type and schedule validation rejects malformed input', () => {
  for (const name of ['', '  ', null, 'a'.repeat(101)]) assert.throws(() => add(emptyData(), { name }), /name/);
  for (const mask of [0, -1, 1.5, '31', 128]) assert.throws(() => add(emptyData(), { mask }), /weekday/);
  assert.throws(() => add(emptyData(), { rule: 'a'.repeat(251) }), /success rule/);
  assert.throws(() => add(emptyData(), { type: 'other' }), /Build or Avoid/);
  assert.equal(add(emptyData(), { name: 'a'.repeat(100), rule: 'b'.repeat(250) }).habits.length, 1);
});

test('generated IDs are unique and attempts to reuse an ID fail', () => {
  let data = emptyData();
  for (let i = 0; i < 64; i += 1) data = addHabit(data, { name: 'Walk', type: 'build' }, MON);
  assert.equal(new Set(data.habits.map(habit => habit.id)).size, 64);
  assert.throws(() => add(add()), /already exists/);
});

test('starter selection is explicit, and duplicates stay blocked after renaming and archiving', () => {
  let data = emptyData();
  assert.equal(data.habits.length, 0);
  assert.equal(STARTERS.filter(habit => habit.type === 'build').length, 9);
  assert.equal(STARTERS.filter(habit => habit.type === 'avoid').length, 5);
  data = addStarter(data, 'starter-reels', MON);
  data = editHabit(data, 'starter-reels', { name: 'No short videos', mask: EVERY_DAY }, MON);
  data = archiveHabit(data, 'starter-reels', MON);
  assert.throws(() => addStarter(data, 'starter-reels', TUE), /already in your habits/);
  assert.throws(() => addStarter(add(emptyData(), { name: 'eXeRcIsE' }), 'starter-exercise', MON), /already/);
  assert.equal(data.habits.length, 1);
});

test('renaming, editing, reordering and permanent deletion preserve unaffected records', () => {
  let data = add(add(add(), { id: 'second', name: 'Drink water' }), { id: 'third', name: 'Read' });
  data = mark(data, MON);
  data = archiveHabit(data, 'second', MON);
  data = editHabit(data, 'first', { name: ' Run ', rule: '  2 km  ', type: 'avoid', mask: EVERY_DAY }, TUE);
  assert.deepEqual(data.habits[0], {
    id: 'first', name: 'Run', rule: '2 km', routine: 'Anytime', cue: '', replacement: '', type: 'build', created: MON, start: MON,
    schedules: [[MON, EVERY_DAY]], activity: [[MON, true]], results: { [MON]: SUCCESS },
  });
  data = moveHabit(data, 'third', -1);
  assert.deepEqual(data.habits.map(habit => habit.id), ['third', 'second', 'first']);
  assert.strictEqual(moveHabit(data, 'third', -1), data);
  const original = data;
  data = deleteHabit(data, 'first');
  assert.deepEqual(data.habits.map(habit => habit.id), ['third', 'second']);
  assert.equal(original.habits[2].results[MON], SUCCESS);
});

test('schedule changes take effect tomorrow and repeated same-day edits replace the pending change', () => {
  let data = mark(add(), MON);
  data = editHabit(data, 'first', { name: 'Walk', mask: 1 }, MON);
  assert.deepEqual(data.habits[0].schedules, [[MON, EVERY_DAY], [TUE, 1]]);
  data = editHabit(data, 'first', { name: 'Walk', mask: 4 }, MON);
  assert.deepEqual(data.habits[0].schedules, [[MON, EVERY_DAY], [TUE, 4]]);
  data = editHabit(data, 'first', { name: 'Walk', mask: EVERY_DAY }, MON);
  assert.deepEqual(data.habits[0].schedules, [[MON, EVERY_DAY]]);
  data = editHabit(data, 'first', { name: 'Walk', mask: 4 }, TUE);
  assert.equal(scheduleAt(data.habits[0], TUE), EVERY_DAY);
  assert.equal(scheduleAt(data.habits[0], WED), 4);
  assert.equal(statusAt(data.habits[0], MON, WED), 'success');
  assert.equal(statusAt(data.habits[0], TUE, WED), 'missed');
  assert.equal(statusAt(data.habits[0], THU, THU), 'rest');
  assert.throws(() => editHabit(data, 'first', { name: 'Walk', mask: 0 }, WED), /weekday/);
});

test('archive preserves the current obligation and restore resumes without filling the gap', () => {
  let data = archiveHabit(mark(add(), MON), 'first', TUE);
  assert.equal(isArchived(data.habits[0]), true);
  assert.equal(statusAt(data.habits[0], TUE, TUE), 'pending');
  data = mark(data, TUE);
  assert.equal(statusAt(data.habits[0], WED, WED), 'inactive');
  assert.throws(() => mark(data, WED), /scheduled/);
  data = restoreHabit(data, 'first', FRI);
  assert.equal(isArchived(data.habits[0]), false);
  assert.deepEqual(data.habits[0].activity, [[MON, true], [WED, false], [FRI, true]]);
  assert.equal(statusAt(data.habits[0], THU, FRI), 'inactive');
  assert.equal(statusAt(data.habits[0], FRI, FRI), 'pending');
  data = mark(data, FRI);
  streaks(data, FRI, 1, 2);
  assert.equal(stats(data, FRI).eligible, 3);
});

test('restoring today or on the first inactive day cancels an archive with no full archived day', () => {
  for (const restored of [MON, TUE]) {
    let data = mark(add(), MON);
    data = archiveHabit(data, 'first', MON);
    data = restoreHabit(data, 'first', restored);
    assert.deepEqual(data.habits[0].activity, [[MON, true]]);
    assert.equal(activeAt(data.habits[0], TUE), true);
    streaks(mark(data, TUE), TUE, 2, 2);
  }
});

test('a full archived interval breaks the current streak even if it only contains rest days', () => {
  let data = mark(add(emptyData(), { day: FRI, mask: WEEKDAYS }), FRI);
  data = archiveHabit(data, 'first', FRI);
  streaks(data, FRI, 1, 1);
  streaks(data, SAT, 0, 1);
  data = restoreHabit(data, 'first', NEXT_MON);
  streaks(mark(data, NEXT_MON), NEXT_MON, 1, 1);
});

test('results can be recorded, corrected, cleared and deduplicated', () => {
  let data = add();
  data = mark(data, MON);
  assert.strictEqual(mark(data, MON), data);
  assert.equal(statusAt(data.habits[0], MON, MON), 'success');
  data = mark(data, MON, FAILURE);
  assert.deepEqual(data.habits[0].results, { [MON]: FAILURE });
  assert.equal(statusAt(data.habits[0], MON, TUE), 'failure');
  data = mark(data, MON, null, TUE);
  assert.deepEqual(data.habits[0].results, {});
  assert.equal(statusAt(data.habits[0], MON, TUE), 'missed');
  assert.strictEqual(mark(data, MON, null, TUE), data);
});

test('dates before creation, rest days, future dates and invalid values cannot be marked', () => {
  const data = add(emptyData(), { day: FRI, mask: WEEKDAYS });
  assert.throws(() => mark(data, THU, SUCCESS, FRI), /scheduled/);
  assert.throws(() => mark(data, SAT, FAILURE, SAT), /scheduled/);
  assert.throws(() => mark(data, NEXT_MON, SUCCESS, FRI), /scheduled/);
  assert.throws(() => mark(data, FRI, 'avoided'), /Invalid result/);
  assert.equal(statusAt(data.habits[0], THU, FRI), 'inactive');
  assert.equal(statusAt(data.habits[0], SAT, FRI), 'future');
});

test('moving the clock backwards cannot invalidate a later recorded result', () => {
  const data = mark(add(), WED);
  assert.throws(() => archiveHabit(data, 'first', MON), /later date/);
  assert.throws(() => editHabit(data, 'first', { name: 'Walk', mask: 1 }, MON), /later date/);
  assert.deepEqual(data.habits[0].results, { [WED]: SUCCESS });
});

test('fixture A: missing Tuesday breaks the streak and pending Thursday is excluded', () => {
  let data = mark(mark(add(), MON), WED);
  const before = weeklyStats(data.habits[0], MON, THU);
  assert.deepEqual([before.successful, before.eligible, before.percent], [2, 3, 67]);
  assert.deepEqual(before.days.map(day => day.status), ['success', 'missed', 'success', 'pending', 'future', 'future', 'future']);
  streaks(data, THU, 1, 1);
  data = mark(data, THU);
  const after = weeklyStats(data.habits[0], MON, THU);
  assert.deepEqual([after.successful, after.eligible, after.percent], [3, 4, 75]);
  streaks(data, THU, 2, 2);
});

test('fixture B: a weekday-only streak crosses a non-scheduled weekend', () => {
  let data = add(emptyData(), { day: FRI, mask: WEEKDAYS });
  data = mark(data, FRI);
  streaks(data, SUN, 1, 1);
  assert.deepEqual(weeklyStats(data.habits[0], MON, SUN).days.slice(4).map(day => day.status),
    ['success', 'rest', 'rest']);
  data = mark(data, NEXT_MON);
  streaks(data, NEXT_MON, 2, 2);
});

test('fixture C: an Avoid slip resets a three-day explicit avoidance streak', () => {
  let data = add(emptyData(), { type: 'avoid' });
  assert.equal(statusAt(data.habits[0], MON, MON), 'pending');
  data = mark(data, MON);
  streaks(data, MON, 1, 1);
  data = mark(mark(data, TUE), WED);
  streaks(data, WED, 3, 3);
  data = mark(data, THU, FAILURE);
  streaks(data, THU, 0, 3);
  assert.equal(statusAt(data.habits[0], THU, THU), 'failure');
  assert.deepEqual(stats(data, THU), { successful: 3, unsuccessful: 1, eligible: 4, current: 0, longest: 3, percent: 75 });
});

test('fixture D: a new pending habit creates no streak or historical misses', () => {
  const data = add(emptyData(), { day: THU });
  const week = weeklyStats(data.habits[0], MON, THU);
  assert.deepEqual([week.successful, week.eligible, week.percent], [0, 0, null]);
  assert.equal(week.days[0].status, 'inactive');
  assert.equal(week.days[3].status, 'pending');
  assert.deepEqual(stats(data, THU), { successful: 0, unsuccessful: 0, eligible: 0, current: 0, longest: 0, percent: null });
});

test('a non-consecutive schedule skips every intervening rest day', () => {
  let data = add(emptyData(), { mask: 1 | 4 });
  data = mark(mark(mark(data, MON), WED), NEXT_MON);
  streaks(data, NEXT_TUE, 3, 3);
  assert.equal(stats(data, NEXT_TUE).eligible, 3);
});

test('historical corrections recalculate current and longest streaks', () => {
  let data = mark(mark(mark(add(), MON), TUE, FAILURE), WED);
  streaks(data, THU, 1, 1);
  data = mark(data, TUE, SUCCESS, THU);
  streaks(data, THU, 3, 3);
  data = mark(data, WED, null, THU);
  streaks(data, THU, 0, 2);
  data = mark(data, THU);
  streaks(data, THU, 1, 2);
});

test('streaks cross a schedule change while counting old and new opportunities', () => {
  let data = mark(mark(add(), MON), TUE);
  data = editHabit(data, 'first', { name: 'Walk', mask: 16 }, TUE);
  data = mark(data, FRI);
  streaks(data, SUN, 3, 3);
  data = mark(data, TUE, null, SUN);
  streaks(data, SUN, 1, 1);
  assert.deepEqual(stats(data, SUN), { successful: 2, unsuccessful: 1, eligible: 3, current: 1, longest: 1, percent: 67 });
});

test('weekly consistency excludes unscheduled, inactive, future and pending dates, and weights opportunities', () => {
  let data = mark(add(), MON);
  data = add(data, { id: 'second', day: WED, mask: 4 });
  data = record(data, 'second', WED, SUCCESS, THU);
  const weekly = data.habits.map(habit => weeklyStats(habit, MON, THU));
  assert.deepEqual(weekly.map(week => [week.successful, week.eligible, week.percent]), [[1, 3, 33], [1, 1, 100]]);
  assert.deepEqual(combinedStats(weekly), { successful: 2, eligible: 4, percent: 50 });
  assert.deepEqual(combinedStats([]), { successful: 0, eligible: 0, percent: null });
  data = archiveHabit(data, 'first', WED);
  const archived = weeklyStats(data.habits[0], MON, FRI);
  assert.deepEqual([archived.successful, archived.eligible, archived.percent], [1, 3, 33]);
});

test('daily totals distinguish explicit failures, past misses and pending opportunities', () => {
  let data = add(add(add(add(), { id: 'two' }), { id: 'three' }), { id: 'four', mask: 4 });
  data = mark(data, MON);
  data = record(data, 'two', MON, FAILURE, MON);
  assert.deepEqual(dailySummary(data.habits, MON, MON), {
    success: 1, failure: 1, pending: 1, missed: 0, scheduled: 3, percent: 33,
  });
  assert.deepEqual(dailySummary(data.habits, MON, TUE), {
    success: 1, failure: 1, pending: 0, missed: 1, scheduled: 3, percent: 33,
  });
  assert.deepEqual(dailySummary(data.habits, WED, TUE), {
    success: 0, failure: 0, pending: 0, missed: 0, scheduled: 4, percent: 0,
  });
  assert.equal(dailySummary([], MON, TUE).percent, null);
});

test('several days without opening the app become missed without writing records', () => {
  let data = mark(add(), MON);
  streaks(data, TUE, 1, 1);
  assert.equal(stats(data, NEXT_MON).unsuccessful, 6);
  streaks(data, NEXT_MON, 0, 1);
  assert.deepEqual(data.habits[0].results, { [MON]: SUCCESS });
  data = mark(data, FRI, SUCCESS, NEXT_MON);
  assert.equal(stats(data, NEXT_MON).unsuccessful, 5);
});

test('a validated future effective start date is inactive until tracking begins', () => {
  const data = add();
  data.habits[0].start = WED;
  validateData(data);
  assert.equal(statusAt(data.habits[0], TUE, FRI), 'inactive');
  assert.equal(statusAt(data.habits[0], WED, FRI), 'missed');
  assert.equal(stats(data, FRI).eligible, 2);
});

test('six years of sparse mixed habits agree with a daily reference and stay fast', () => {
  const first = '2020-01-01';
  const last = '2026-01-01';
  const patterns = [127, 31, 42, 96, 21, 64, 113, 9, 47, 35, 77, 16, 125, 93, 66, 27];
  const data = emptyData();
  const reference = [];
  let totalRecords = 0;
  for (const [index, mask] of patterns.entries()) {
    const habit = add(emptyData(), { day: first, id: `habit-${index}`, mask, type: index % 2 ? 'avoid' : 'build' }).habits[0];
    const changedMask = mask ^ 2;
    habit.schedules.push(['2022-01-01', changedMask]);
    habit.activity.push(['2023-02-01', false], ['2023-05-01', true]);
    const counts = { successful: 0, unsuccessful: 0, eligible: 0, current: 0, longest: 0, percent: null };
    for (let day = first, step = 0; day <= last; day = addDays(day, 1), step += 1) {
      const weekday = (calendarDate(day).getUTCDay() + 6) % 7;
      if (day >= '2023-02-01' && day < '2023-05-01') {
        counts.current = 0;
        continue;
      }
      if (!((day < '2022-01-01' ? mask : changedMask) & (1 << weekday))) continue;
      const seed = (step * 53 + index * 11) % 23;
      const value = seed < 17 ? SUCCESS : seed < 20 ? FAILURE : null;
      if (value) {
        habit.results[day] = value;
        totalRecords += 1;
      } else if (day === last) continue;
      counts.eligible += 1;
      if (value === SUCCESS) {
        counts.successful += 1;
        counts.current += 1;
        counts.longest = Math.max(counts.longest, counts.current);
      } else {
        counts.unsuccessful += 1;
        counts.current = 0;
      }
    }
    counts.percent = Math.round(100 * counts.successful / counts.eligible);
    data.habits.push(habit);
    reference.push(counts);
  }
  assert.ok(totalRecords > 10_000);
  validateData(data);
  const started = performance.now();
  for (let i = 0; i < 5; i += 1) {
    assert.deepEqual(data.habits.map(habit => lifetimeStats(habit, last)), reference);
  }
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1_500, `Five full recalculations took ${elapsed.toFixed(1)} ms`);
  assert.equal(weeklyStats(data.habits[0], weekStart(last), last).days.length, 7);
});
