const DAY_MS = 86_400_000;
export const FIRST_DATE = '0001-01-01';
export const LAST_DATE = '9999-12-31';

function dayNumber(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getTime() / DAY_MS;
}

export function ordinal(date) {
  return dayNumber(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)));
}

export function dateFromOrdinal(day) {
  const date = new Date(day * DAY_MS);
  const year = date.getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) return null;
  return [
    String(year).padStart(4, '0'),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

export function isDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && dateFromOrdinal(ordinal(date)) === date;
}

export function addDays(date, days) {
  return dateFromOrdinal(ordinal(date) + days);
}

// UTC indexes represent calendar days only. The clock is always read in local time.
export function localDate(now = new Date()) {
  return dateFromOrdinal(dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate()));
}

export function untilMidnight(now = new Date()) {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next - now;
}

export function weekday(day) {
  return ((day + 3) % 7 + 7) % 7;
}

export function weekStart(date) {
  const day = ordinal(date);
  return dateFromOrdinal(day - weekday(day));
}

export function calendarDate(date) {
  return new Date(ordinal(date) * DAY_MS);
}
