import { addDays, weekStart } from './calendar.mjs';
import { FAILURE, dailySummary, lifetimeStats, percentage, statusAt } from './model.mjs';

export const isRecorded = status => status === 'success' || status === 'failure';
export const isUnmarked = status => status === 'pending' || status === 'missed';
export const isScheduled = status => isRecorded(status) || isUnmarked(status);

export function dailyRows(habits, day, today, filter = 'all') {
  return habits.map(habit => ({ habit, status: statusAt(habit, day, today) }))
    .filter(({ status }) => filter === 'remaining' ? isUnmarked(status)
      : filter === 'recorded' ? isRecorded(status) : isScheduled(status));
}

export function dayTotals(habits, day, today) {
  const totals = dailySummary(habits, day, today);
  const recorded = totals.success + totals.failure;
  return { ...totals, recorded, remaining: totals.pending + totals.missed,
    allRecorded: totals.scheduled > 0 && recorded === totals.scheduled,
    perfect: totals.scheduled > 0 && totals.success === totals.scheduled };
}

export function recovery(habit, today) {
  const current = statusAt(habit, today, today);
  if (current !== 'pending' && current !== 'success') return null;
  for (let day = addDays(today, -1); day && day >= habit.start; day = addDays(day, -1)) {
    const previous = statusAt(habit, day, today);
    if (previous === 'rest') continue;
    if (previous === 'failure' || previous === 'missed') return current === 'success' ? 'recovered' : previous;
    break;
  }
  return null;
}

export const PERIODS = [
  ['week', 'This week'], ['7', 'Last 7 days'], ['30', 'Last 30 days'],
  ['month', 'This month'], ['lifetime', 'Lifetime'],
];

export function periodStart(period, day, habits) {
  if (period === 'week') return weekStart(day);
  if (period === 'month') return day.slice(0, 7) + '-01';
  if (period === 'lifetime') return habits.reduce((first, habit) => habit.start < first ? habit.start : first, day);
  return addDays(day, 1 - Number(period)) ?? '0001-01-01';
}

export function periodStats(habits, first, last, today, lifetime = false) {
  const totals = { successful: 0, eligible: 0, failures: 0, missed: 0, perfect: 0, days: 0 };
  if (lifetime) {
    for (const habit of habits) {
      const stats = lifetimeStats(habit, today);
      totals.successful += stats.successful;
      totals.eligible += stats.eligible;
      totals.failures += Object.entries(habit.results).filter(([day, value]) => day <= today && value === FAILURE).length;
    }
    totals.missed = totals.eligible - totals.successful - totals.failures;
  }
  for (let day = first; day && day <= last && day <= today; day = addDays(day, 1)) {
    const count = dayTotals(habits, day, today);
    if (!lifetime) {
      totals.successful += count.success;
      totals.eligible += count.recorded + count.missed;
      totals.failures += count.failure;
      totals.missed += count.missed;
    }
    if (count.perfect) totals.perfect += 1;
    if (count.scheduled && (day < today || count.allRecorded)) totals.days += 1;
  }
  return { ...totals, percent: percentage(totals.successful, totals.eligible) };
}

export function insights(habits, today) {
  const observations = [];
  const yesterday = addDays(today, -1);
  const recentStart = addDays(today, -7);
  const earlierStart = addDays(today, -14);
  if (!earlierStart) return observations;

  const recent = periodStats(habits, earlierStart, yesterday, today);
  if (recent.days >= 7) {
    observations.push(`All scheduled habits were successful on ${recent.perfect} of ${recent.days} eligible days in the last 14 completed days.`);
  }
  const trends = [];
  for (const habit of habits) {
    const prior = periodStats([habit], earlierStart, addDays(recentStart, -1), today);
    const current = periodStats([habit], recentStart, yesterday, today);
    if (prior.eligible < 4 || current.eligible < 4 || habit.start > earlierStart) continue;
    const change = current.successful / current.eligible - prior.successful / prior.eligible;
    if (Math.abs(change) >= 0.14) trends.push({ habit, prior, current, change });
  }
  trends.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  for (const { habit, prior, current, change } of trends.slice(0, 2)) {
    observations.push(`${habit.name} ${change > 0 ? 'improved' : 'declined'} from ${prior.successful}/${prior.eligible} (${prior.percent}%) to ${current.successful}/${current.eligible} (${current.percent}%) across the last two completed 7-day periods.`);
  }
  if (recent.eligible >= 7 && recent.missed && observations.length < 3) {
    observations.push(`${recent.missed} of ${recent.eligible} opportunities went unmarked in the last 14 completed days.`);
  }
  return observations.slice(0, 3);
}
