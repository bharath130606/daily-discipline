import { APP_ID, SCHEMA, emptyData, migrateData, record, validTimestamp } from './model.mjs';

export const SAVE_KEY = 'daily-discipline:save:v1';

export function makeBackup(data, exportedAt) {
  return JSON.stringify({ ...data, exportedAt });
}

export function readBackup(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!file || file.app !== APP_ID || ![1, SCHEMA].includes(file.version) || !validTimestamp(file.exportedAt)) {
    throw new Error('Choose a Daily Discipline JSON backup with a supported version.');
  }
  const { exportedAt, ...data } = file;
  return migrateData(data);
}

export function resultCount(data) {
  return data.habits.reduce((total, habit) => total + Object.keys(habit.results).length, 0);
}

function staleSave() {
  const error = new Error('Another tab changed this save. The latest data is loaded. Review it and try again.');
  error.code = 'stale';
  return error;
}

function storageFailure(error) {
  if (error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return new Error('Browser storage is full or its quota is unavailable. Export a backup before freeing space.');
  }
  return new Error('Browser storage is unavailable. Allow site storage or open the app in a regular browser window.');
}

export function createStore(getStorage) {
  function readRaw() {
    try {
      return getStorage().getItem(SAVE_KEY);
    } catch (error) {
      throw storageFailure(error);
    }
  }

  function read() {
    const raw = readRaw();
    if (raw === null) return { raw, data: emptyData(), rollback: null };
    let envelope;
    let rollback = null;
    try {
      envelope = JSON.parse(raw);
      if (envelope?.data?.app === APP_ID && envelope.data.version > SCHEMA) {
        return { raw, data: null, rollback: null, newer: true };
      }
      if (envelope?.rollback != null) rollback = migrateData(envelope.rollback);
      if (!envelope || Object.keys(envelope).length !== 2
        || !Object.hasOwn(envelope, 'data') || !Object.hasOwn(envelope, 'rollback')) {
        throw new Error('Invalid save container.');
      }
      return { raw, data: migrateData(envelope.data), rollback };
    } catch {
      return { raw, data: null, rollback };
    }
  }

  function commit(previous, data, rollback) {
    // One atomic setItem commits both values. Replacement cannot succeed without its rollback.
    const raw = JSON.stringify({ data, rollback });
    if (readRaw() !== previous.raw) throw staleSave();
    if (raw === previous.raw) return previous;
    try {
      getStorage().setItem(SAVE_KEY, raw);
    } catch (error) {
      throw storageFailure(error);
    }
    if (readRaw() !== raw) {
      const error = new Error('The browser could not verify this save. Review the stored data and try again.');
      error.code = 'unverified';
      throw error;
    }
    return { raw, data, rollback };
  }

  function migrate(previous) {
    requireSave(previous);
    return commit(previous, previous.data, previous.rollback);
  }

  function undo(previous, action, today) {
    if (previous.raw !== action.raw) throw staleSave();
    return save(previous, data => record(data, action.id, action.day, action.before, today));
  }

  function requireSave(previous) {
    if (!previous.data) throw new Error('Use the recovery controls for this unreadable save.');
  }

  function save(previous, update) {
    requireSave(previous);
    if (readRaw() !== previous.raw) throw staleSave();
    const data = update(previous.data);
    return data === previous.data ? previous : commit(previous, data, previous.rollback);
  }

  function replace(previous, data) {
    requireSave(previous);
    return commit(previous, migrateData(data), migrateData(previous.data));
  }

  function restore(previous) {
    requireSave(previous);
    if (!previous.rollback) throw new Error('There is no previous save to restore.');
    return commit(previous, migrateData(previous.rollback), migrateData(previous.data));
  }

  function recover(previous, data) {
    if (previous.newer || previous.data || previous.raw === null) throw new Error('There is no unreadable save to recover.');
    return commit(previous, migrateData(data), previous.rollback);
  }

  return { read, save, replace, restore, recover, migrate, undo };
}

export function withSaveLock(locks, callback) {
  return locks ? locks.request(SAVE_KEY, callback) : callback();
}
