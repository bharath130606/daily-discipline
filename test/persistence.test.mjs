import test from 'node:test';
import assert from 'node:assert/strict';
import { FAILURE, SUCCESS, addHabit, archiveHabit, editHabit, emptyData, record, restoreHabit } from '../model.mjs';
import { SAVE_KEY, createStore, makeBackup, readBackup, resultCount, withSaveLock } from '../persistence.mjs';

const DAY = '2026-12-14';
const EXPORTED = '2026-12-20T18:00:00.000Z';
const ID = 'habit-unicode';

function sample() {
  let data = addHabit(emptyData(), { name: '深呼吸 🌱', rule: 'धीरे और नियमित', type: 'build' }, DAY, () => ID);
  data = record(data, ID, DAY, SUCCESS, DAY);
  data = editHabit(data, ID, { name: '深呼吸 🌱', rule: 'धीरे और नियमित', mask: 31 }, '2026-12-15');
  data = archiveHabit(data, ID, '2026-12-16');
  data = restoreHabit(data, ID, '2026-12-18');
  data = record(data, ID, '2026-12-18', FAILURE, '2026-12-18');
  return { ...data, lastExport: '2026-12-18T18:00:00.000Z' };
}

function memoryStorage() {
  const entries = new Map();
  return {
    quota: Infinity,
    disabled: false,
    silent: false,
    getItem(key) {
      if (this.disabled) throw new DOMException('Denied', 'SecurityError');
      return entries.get(key) ?? null;
    },
    setItem(key, value) {
      if (this.disabled) throw new DOMException('Denied', 'SecurityError');
      if (value.length > this.quota) throw new DOMException('Full', 'QuotaExceededError');
      if (!this.silent) entries.set(key, value);
    },
  };
}

function setup() {
  const storage = memoryStorage();
  const store = createStore(() => storage);
  return { storage, store };
}

function fileWith(change) {
  const file = JSON.parse(makeBackup(sample(), EXPORTED));
  change(file, file.habits[0]);
  return JSON.stringify(file);
}

test('full backup round trip preserves Unicode, IDs, history, sparse records and metadata', () => {
  const data = sample();
  const text = makeBackup(data, EXPORTED);
  assert.equal(JSON.parse(text).exportedAt, EXPORTED);
  assert.equal(JSON.parse(text).app, 'daily-discipline');
  assert.equal(JSON.parse(text).version, 2);
  assert.deepEqual(readBackup(text), data);
  assert.equal(resultCount(readBackup(text)), 2);
  const { store } = setup();
  const imported = store.replace(store.read(), readBackup(text));
  assert.deepEqual(store.read(), imported);
});

test('backup array order and backup preferences survive replacement and restoration', () => {
  const data = addHabit(sample(), { name: 'Walk', type: 'avoid' }, DAY, () => 'habit-walk');
  data.habits.reverse();
  const { store } = setup();
  store.replace(store.read(), readBackup(makeBackup(data, EXPORTED)));
  store.replace(store.read(), emptyData());
  assert.deepEqual(store.restore(store.read()).data, data);
  assert.deepEqual(store.read().data.habits.map(habit => habit.id), ['habit-walk', ID]);
  assert.equal(store.read().data.lastExport, data.lastExport);
});

test('corrupt JSON, unrelated files and unsupported schema versions are rejected', () => {
  assert.throws(() => readBackup('{oops'), /valid JSON/);
  assert.throws(() => readBackup('null'), /supported version/);
  assert.throws(() => readBackup('{"habits":[]}'), /supported version/);
  assert.throws(() => readBackup(fileWith(file => { file.app = 'other'; })), /supported version/);
  assert.throws(() => readBackup(fileWith(file => { file.version = 99; })), /supported version/);
  assert.throws(() => readBackup(fileWith(file => { file.exportedAt = '2026-02-29T18:00:00.000Z'; })), /supported version/);
  assert.throws(() => readBackup(fileWith(file => { file.unexpected = {}; })), /structure/);
  assert.throws(() => readBackup(fileWith(file => { file.lastExport = 0; })), /backup information/);
});

test('duplicate and malformed habit IDs are rejected', () => {
  assert.throws(() => readBackup(fileWith((file, habit) => file.habits.push(habit))), /duplicate habit ID/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.id = 'has space'; })), /habit ID/);
});

test('invalid dates, results and result opportunities are rejected', () => {
  for (const date of ['2026-02-30', '2026-12-18T00:00:00Z', '2026-12-13', '2026-12-17', '2026-12-19']) {
    assert.throws(() => readBackup(fileWith((_, habit) => { habit.results[date] = SUCCESS; })), /invalid date, result/);
  }
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.results[DAY] = 'slipped'; })), /invalid date, result/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.results = []; })), /malformed results/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.created = '2026-13-01'; })), /valid calendar date/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.start = '2026-12-13'; })), /before it was created/);
});

test('malformed schedules, archive transitions, habit types and text are rejected', () => {
  for (const history of [[], [[DAY, 0]], [[DAY, 128]], [[DAY, 127], [DAY, 31]], [[DAY, 127], ['2026-12-15', 127]]]) {
    assert.throws(() => readBackup(fileWith((_, habit) => { habit.schedules = history; })), /invalid history/);
  }
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.activity = [[DAY, false]]; })), /invalid history/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.activity = [[DAY, true], ['2026-12-18', true]]; })), /invalid history/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.type = 'old-type'; })), /invalid type/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.name = ' '; })), /name/);
  assert.throws(() => readBackup(fileWith((_, habit) => { habit.rule = null; })), /success rule/);
});

test('failed validation leaves both the current save and rollback unchanged', () => {
  const { storage, store } = setup();
  const current = store.replace(store.read(), sample());
  assert.throws(() => store.replace(current, readBackup('invalid')), /valid JSON/);
  assert.throws(() => store.replace(current, { ...sample(), version: 99 }), /schema version/);
  assert.equal(storage.getItem(SAVE_KEY), current.raw);
  assert.deepEqual(store.read(), current);
});

test('reset retains one validated previous save and restoring it preserves both saves', () => {
  const { store } = setup();
  const saved = store.save(store.read(), sample);
  const reset = store.replace(saved, emptyData());
  assert.deepEqual(reset.rollback, saved.data);
  assert.deepEqual(store.read().data, emptyData());
  const restored = store.restore(store.read());
  assert.deepEqual(restored.data, saved.data);
  assert.deepEqual(restored.rollback, emptyData());
  assert.deepEqual(store.read(), restored);
});

test('quota exhaustion during a regular write keeps the original save', () => {
  const { store, storage } = setup();
  const current = store.save(store.read(), sample);
  storage.quota = current.raw.length;
  assert.throws(() => store.save(current, data => addHabit(data, { name: 'Walk', type: 'build' }, DAY)), /storage is full/);
  assert.deepEqual(store.read(), current);
});

test('destructive replacement aborts if there is no space for its rollback snapshot', () => {
  const { store, storage } = setup();
  const current = store.replace(store.read(), sample());
  const larger = { ...sample(), habits: [...sample().habits, { ...sample().habits[0], id: 'two' }] };
  storage.quota = JSON.stringify({ data: larger, rollback: null }).length;
  assert.throws(() => store.replace(current, larger), /storage is full/);
  assert.deepEqual(store.read(), current);
});

test('storage can be unavailable to read or fail to persist despite accepting a write', () => {
  const { storage, store } = setup();
  storage.disabled = true;
  assert.throws(() => store.read(), /storage is unavailable/);
  storage.disabled = false;
  const before = store.read();
  storage.disabled = true;
  assert.throws(() => store.save(before, sample), /storage is unavailable/);
  storage.disabled = false;
  storage.silent = true;
  assert.throws(() => store.replace(before, sample()), /could not verify this save/);
  assert.deepEqual(store.read(), before);
});

test('corrupt raw storage stays available untouched until an explicit recovery', () => {
  const { storage, store } = setup();
  const raw = '{truncated';
  storage.setItem(SAVE_KEY, raw);
  const corrupt = store.read();
  assert.deepEqual(corrupt, { raw, data: null, rollback: null });
  assert.throws(() => store.save(corrupt, sample), /recovery controls/);
  assert.throws(() => store.replace(corrupt, emptyData()), /recovery controls/);
  assert.equal(storage.getItem(SAVE_KEY), raw);
  assert.deepEqual(store.recover(corrupt, sample()).data, sample());
});

test('a valid stored rollback can be recovered from a malformed primary', () => {
  const { storage, store } = setup();
  storage.setItem(SAVE_KEY, JSON.stringify({ data: {}, rollback: sample() }));
  const corrupt = store.read();
  assert.equal(corrupt.data, null);
  assert.deepEqual(corrupt.rollback, sample());
  assert.deepEqual(store.recover(corrupt, corrupt.rollback).data, sample());
});

test('another app’s keys survive normal writes, import, reset and rollback', () => {
  const { storage, store } = setup();
  storage.setItem('other-app:save', 'keep');
  storage.setItem('daily-discipline-unrelated', 'also keep');
  store.save(store.read(), sample);
  store.replace(store.read(), emptyData());
  store.replace(store.read(), sample());
  store.restore(store.read());
  assert.equal(storage.getItem('other-app:save'), 'keep');
  assert.equal(storage.getItem('daily-discipline-unrelated'), 'also keep');
});

test('a stale tab cannot replace or modify a newer save', () => {
  const { storage, store } = setup();
  const other = createStore(() => storage);
  const firstTab = store.read();
  const secondTab = other.read();
  const updated = store.save(firstTab, sample);
  assert.throws(() => other.save(secondTab, sample), error => error.code === 'stale');
  assert.throws(() => other.replace(secondTab, emptyData()), error => error.code === 'stale');
  assert.deepEqual(other.read(), updated);
});

test('the optional cross-tab lock is namespaced and has a fallback', async () => {
  const locks = { async request(name, callback) {
    assert.equal(name, SAVE_KEY);
    return callback();
  } };
  assert.equal(await withSaveLock(locks, () => 'locked'), 'locked');
  assert.equal(withSaveLock(undefined, () => 'fallback'), 'fallback');
});
