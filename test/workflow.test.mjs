import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../calendar.mjs';
import {
  FAILURE, SUCCESS, addHabit, archiveHabit, editHabit, emptyData, lifetimeStats,
  moveHabit, record, restoreHabit, weeklyStats,
} from '../model.mjs';
import { SAVE_KEY, createStore, readBackup } from '../persistence.mjs';
import { dailyRows, dayTotals, insights, periodStart, periodStats, recovery } from '../workflow.mjs';

const MON = '2026-12-14';
const TODAY = '2026-12-17';
const create = (data, id, date = TODAY, fields = {}) =>
  addHabit(data, { name: id, type: 'build', ...fields }, date, () => id);
const mark = (data, id, day, value = SUCCESS, today = TODAY) => record(data, id, day, value, today);

test('six habits distinguish daily completion, eligible consistency, filters and a fully recorded imperfect day', () => {
  let data = emptyData();
  for (let index = 1; index <= 6; index++) data = create(data, String(index), TODAY, { type: index === 5 ? 'avoid' : 'build' });
  for (const id of ['1', '2', '3', '4']) data = mark(data, id, TODAY);
  data = mark(data, '5', TODAY, FAILURE);
  const counts = dayTotals(data.habits, TODAY, TODAY);
  assert.equal(counts.percent, 67);
  assert.equal(counts.recorded, 5);
  assert.equal(counts.remaining, 1);
  assert.equal(counts.allRecorded, false);
  assert.equal(periodStats(data.habits, TODAY, TODAY, TODAY).percent, 80);
  assert.deepEqual(dailyRows(data.habits, TODAY, TODAY, 'remaining').map(row => row.habit.id), ['6']);
  assert.equal(dailyRows(data.habits, TODAY, TODAY, 'recorded').length, 5);
  data = mark(data, '6', TODAY);
  assert.equal(dayTotals(data.habits, TODAY, TODAY).allRecorded, true);
  assert.equal(dayTotals(data.habits, TODAY, TODAY).perfect, false);
  assert.equal(dayTotals(data.habits, TODAY, TODAY).percent, 83);
  assert.equal(dailyRows(data.habits, TODAY, TODAY, 'remaining').length, 0);
  assert.equal(dayTotals([], TODAY, TODAY).percent, null);
  assert.equal(dayTotals([], TODAY, TODAY).perfect, false);
});

test('weekly, monthly and weighted periods exclude pending today but include historical unmarked opportunities', () => {
  let data = create(emptyData(), 'Exercise', MON);
  data = mark(mark(data, 'Exercise', MON), 'Exercise', '2026-12-16');
  const week = weeklyStats(data.habits[0], MON, TODAY);
  assert.deepEqual(week.days.map(day => day.status), ['success', 'missed', 'success', 'pending', 'future', 'future', 'future']);
  assert.equal(week.percent, 67);
  assert.equal(lifetimeStats(data.habits[0], TODAY).current, 1);
  data = mark(data, 'Exercise', TODAY);
  assert.equal(weeklyStats(data.habits[0], MON, TODAY).percent, 75);
  assert.equal(lifetimeStats(data.habits[0], TODAY).current, 2);
  data = create(data, 'Avoid-clips', TODAY, { type: 'avoid' });
  data = mark(data, 'Avoid-clips', TODAY, FAILURE);
  assert.equal(periodStart('7', TODAY, data.habits), '2026-12-11');
  assert.equal(periodStart('30', TODAY, data.habits), '2026-11-18');
  assert.equal(periodStart('month', TODAY, data.habits), '2026-12-01');
  const expected = { successful: 3, eligible: 5, failures: 1, missed: 1, perfect: 2, days: 4, percent: 60 };
  assert.deepEqual(periodStats(data.habits, MON, TODAY, TODAY), expected);
  assert.deepEqual(periodStats(data.habits, MON, TODAY, TODAY, true), expected);
  assert.deepEqual(dayTotals(data.habits, '2026-12-16', TODAY),
    { success: 1, failure: 0, missed: 0, pending: 0, scheduled: 1, percent: 100, recorded: 1, remaining: 0, allRecorded: true, perfect: true });
  assert.equal(periodStats([], MON, TODAY, TODAY).percent, null);
});

test('routine changes keep results and support ordering relative to the other members of a group', () => {
  let data = create(emptyData(), 'First', MON, { routine: 'Morning' });
  data = create(data, 'Other', MON, { routine: 'Evening', mask: 1 });
  data = create(data, 'Second', MON, { routine: 'Morning' });
  data = mark(data, 'Second', MON);
  data = moveHabit(data, 'Second', -1, true);
  assert.deepEqual(data.habits.map(habit => habit.id), ['Second', 'Other', 'First']);
  const group = data.habits.filter(habit => habit.routine === 'Morning');
  assert.equal(dayTotals(group, MON, TODAY).success, 1);
  assert.equal(dayTotals(group, TODAY, TODAY).scheduled, 2);
  assert.equal(dailyRows(data.habits, TODAY, TODAY).length, 2);
  const edited = editHabit(data, 'Second', { name: 'Second', mask: 127, routine: 'Daytime', cue: 'After breakfast' }, TODAY);
  assert.equal(edited.habits[0].routine, 'Daytime');
  assert.equal(edited.habits[0].cue, 'After breakfast');
  assert.deepEqual(edited.habits[0].results, data.habits[0].results);
});

test('recovery follows the previous scheduled opportunity across rest and schedule changes', () => {
  const friday = '2026-12-11';
  let data = create(emptyData(), 'Walk', friday, { mask: 31 });
  assert.equal(recovery(data.habits[0], friday), null);
  assert.equal(recovery(data.habits[0], MON), 'missed');
  data = mark(data, 'Walk', friday, FAILURE);
  data = editHabit(data, 'Walk', { name: 'Walk', mask: 1 }, friday);
  assert.equal(recovery(data.habits[0], MON), 'failure');
  assert.equal(recovery(mark(data, 'Walk', MON, FAILURE).habits[0], MON), null);
  assert.equal(recovery(mark(data, 'Walk', MON).habits[0], MON), 'recovered');
  data = restoreHabit(archiveHabit(data, 'Walk', friday), 'Walk', MON);
  assert.equal(recovery(data.habits[0], MON), null);
});

test('insights require enough data and compare completed periods by opportunity rate', () => {
  let data = create(emptyData(), 'Run', TODAY);
  assert.deepEqual(insights(data.habits, TODAY), []);
  data = create(emptyData(), 'Run', addDays(TODAY, -14));
  for (const offset of [-14, -13, -7, -6, -5, -4, -3]) data = mark(data, 'Run', addDays(TODAY, offset));
  const notes = insights(data.habits, TODAY);
  assert.ok(notes.some(note => note.includes('improved from 2/7 (29%) to 5/7 (71%)')));
  assert.deepEqual(insights(mark(data, 'Run', TODAY).habits, TODAY), notes);
  assert.ok(!insights(mark(data, 'Run', addDays(TODAY, -7), FAILURE).habits, TODAY).some(note => note.includes('5/7')));
});

function setup(raw = null) {
  let current = raw;
  const storage = {
    limit: Infinity,
    getItem: key => key === SAVE_KEY ? current : null,
    setItem(key, value) {
      assert.equal(key, SAVE_KEY);
      if (value.length > this.limit) throw new DOMException('Full', 'QuotaExceededError');
      current = value;
    },
  };
  return { store: createStore(() => storage), storage };
}

test('undo restores successful, unsuccessful and cleared records and rejects stale updates after another tab saves', () => {
  const { store } = setup();
  let previous = store.save(store.read(), data => create(data, 'Walk'));
  for (const [before, after] of [[null, SUCCESS], [SUCCESS, FAILURE], [FAILURE, null]]) {
    previous = store.save(previous, data => mark(data, 'Walk', TODAY, before));
    const changed = store.save(previous, data => mark(data, 'Walk', TODAY, after));
    const action = { raw: changed.raw, id: 'Walk', day: TODAY, before };
    assert.deepEqual(store.undo(changed, action, TODAY).data, previous.data);
    previous = store.read();
  }
  const otherTab = store.save(previous, data => create(data, 'Other-habit'));
  assert.throws(() => store.undo(previous, { raw: previous.raw, id: 'Walk', day: TODAY, before: SUCCESS }, TODAY),
    error => error.code === 'stale');
  assert.deepEqual(store.read(), otherTab);
});

function legacy(data) {
  const { grouped, ...original } = data;
  return {
    ...original, version: 1,
    habits: data.habits.map(({ routine, cue, replacement, ...habit }) => habit),
  };
}

test('v1 migration and backup import preserve many years of history, schedules, timestamps and rollback', () => {
  let data = create(emptyData(), 'Walk', '2020-01-01');
  for (let index = 0; index < 2300; index += 3) {
    const day = addDays('2020-01-01', index);
    data = mark(data, 'Walk', day, index % 2 ? SUCCESS : FAILURE);
  }
  const prior = data;
  data = editHabit(data, 'Walk', { name: 'Walk', mask: 31 }, '2026-10-12');
  data = archiveHabit(data, 'Walk', '2026-11-10');
  data = restoreHabit(data, 'Walk', '2026-11-15');
  data = { ...data, lastExport: '2026-11-20T12:00:00.000Z' };
  const original = legacy(data);
  const raw = JSON.stringify({ data: original, rollback: legacy(prior) });
  const { store, storage } = setup(raw);
  const read = store.read();
  assert.equal(read.data.habits[0].routine, 'Anytime');
  assert.equal(read.data.habits[0].cue, '');
  assert.equal(read.data.habits[0].replacement, '');
  assert.deepEqual(legacy(read.rollback), legacy(prior));
  assert.deepEqual(legacy(read.data), original);
  assert.deepEqual(lifetimeStats(read.data.habits[0], TODAY), lifetimeStats(original.habits[0], TODAY));
  assert.deepEqual(readBackup(JSON.stringify({ ...original, exportedAt: data.lastExport })), read.data);
  storage.limit = raw.length;
  assert.throws(() => store.migrate(read), /storage is full/);
  assert.equal(storage.getItem(SAVE_KEY), raw);
  storage.limit = Infinity;
  const migrated = store.migrate(read);
  assert.equal(JSON.parse(migrated.raw).data.version, 2);
  assert.deepEqual(store.migrate(store.read()), migrated);
  assert.throws(() => store.save(read, saved => create(saved, 'Stale')), error => error.code === 'stale');
});

test('invalid legacy and future saves remain intact and future saves cannot be reset through recovery', () => {
  const old = legacy(create(emptyData(), 'Walk'));
  old.habits[0].results[TODAY] = 99;
  const raw = JSON.stringify({ data: old, rollback: null });
  const { store } = setup(raw);
  assert.equal(store.read().data, null);
  assert.throws(() => store.migrate(store.read()), /recovery controls/);
  assert.equal(store.read().raw, raw);
  const future = setup(JSON.stringify({ data: { ...old, version: 99 }, rollback: null })).store;
  assert.equal(future.read().newer, true);
  assert.throws(() => future.recover(future.read(), emptyData()), /unreadable save/);
});
