import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  FIRST_DATE, LAST_DATE, addDays, isDate, localDate, weekStart,
} from '../calendar.mjs';

test('calendar arithmetic handles month and year boundaries in both directions', () => {
  assert.equal(addDays('2026-04-30', 1), '2026-05-01');
  assert.equal(addDays('2026-05-01', -1), '2026-04-30');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(weekStart('2027-01-01'), '2026-12-28');
  assert.equal(weekStart('2027-01-03'), '2026-12-28');
  assert.equal(weekStart('2027-01-04'), '2027-01-04');
});

test('leap day follows Gregorian rules and invalid dates are rejected', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2024-02-29', 1), '2024-03-01');
  assert.equal(addDays('2000-02-28', 1), '2000-02-29');
  assert.equal(addDays('2100-02-28', 1), '2100-03-01');
  for (const day of ['2026-02-29', '0000-01-01', '2024-02-30', '2026-13-01', '2026-1-01', '2026-12-00', 20261201]) {
    assert.equal(isDate(day), false);
  }
  assert.equal(isDate('0099-01-01'), true);
  assert.equal(weekStart(FIRST_DATE), FIRST_DATE);
  assert.equal(addDays(FIRST_DATE, -1), null);
  assert.equal(addDays(LAST_DATE, 1), null);
});

test('local date rolls over at local midnight', () => {
  assert.equal(localDate(new Date(2026, 11, 31, 23, 59, 59, 999)), '2026-12-31');
  assert.equal(localDate(new Date(2027, 0, 1, 0, 0, 0)), '2027-01-01');
});

function inTimezone(timezone, code) {
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { addDays, localDate, untilMidnight, weekStart } from ${JSON.stringify(new URL('../calendar.mjs', import.meta.url).href)};
    ${code}
  `], { env: { ...process.env, TZ: timezone } });
}

test('Asia/Kolkata local midnight differs from the UTC day boundary', () => {
  inTimezone('Asia/Kolkata', `
    const before = new Date('2026-12-19T18:29:59.999Z');
    assert.equal(localDate(before), '2026-12-19');
    assert.equal(untilMidnight(before), 1);
    assert.equal(localDate(new Date('2026-12-19T18:30:00.000Z')), '2026-12-20');
    assert.equal(weekStart(localDate(new Date('2026-12-20T18:30:00.000Z'))), '2026-12-21');
  `);
});

test('America/New_York spring and fall transitions still use whole calendar days', () => {
  inTimezone('America/New_York', `
    assert.equal(localDate(new Date('2026-03-08T04:59:59.999Z')), '2026-03-07');
    assert.equal(untilMidnight(new Date(2026, 2, 8, 0)), 23 * 3600000);
    assert.equal(untilMidnight(new Date(2026, 10, 1, 0)), 25 * 3600000);
    assert.equal(addDays('2026-03-08', 1), '2026-03-09');
    assert.equal(addDays('2026-11-01', 1), '2026-11-02');
    assert.equal(localDate(new Date('2026-11-02T04:59:59.999Z')), '2026-11-01');
    assert.equal(localDate(new Date('2026-11-02T05:00:00.000Z')), '2026-11-02');
  `);
});
