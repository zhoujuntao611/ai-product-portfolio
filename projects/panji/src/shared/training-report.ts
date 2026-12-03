import { monday, shiftDate, stats } from './domain';
import type { State, Stats } from './domain';

export type ReportPeriod = 'week' | 'month';
interface DateRange { from: string; to: string }
interface ReportMetric { label: string; value: number | null; unit: string }
const DAY_MS = 86400000;

function calendarRange(day: string, period: ReportPeriod, offset: number): DateRange {
  if (period === 'week') {
    const from = shiftDate(monday(day), offset * 7);
    return { from, to: shiftDate(from, 6) };
  }
  const first = new Date(day.slice(0, 7) + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() + offset);
  const from = first.toISOString().slice(0, 10);
  first.setUTCMonth(first.getUTCMonth() + 1, 0);
  const to = first.toISOString().slice(0, 10);
  return { from, to };
}

function duration(range: DateRange): number {
  return (Date.parse(range.to) - Date.parse(range.from)) / DAY_MS + 1;
}

const dateLabel = (range: DateRange) => range.from + ' 至 ' + range.to;
const shortDay = (date: string) => Number(date.slice(5, 7)) + '/' + Number(date.slice(8));

function metrics(s: Stats): ReportMetric[] {
  return [
    { label: '训练次数', value: s.sessions, unit: '次' },
    { label: '已记录时长', value: s.missingDuration > 0 && s.missingDuration === s.sessions ? null : s.minutes, unit: '分' },
    { label: '线路尝试', value: s.attempts, unit: '次' },
    { label: '完成率', value: s.completionRate, unit: '%' },
  ];
}

export function reportMetricLabel(metric: ReportMetric): string {
  return metric.value === null ? '—' : metric.value + (metric.unit === '%' ? '%' : ' ' + metric.unit);
}

export function trainingReport(original: State, day: string, period: ReportPeriod, offset = 0, gymId = '') {
  const state = { ...original,
    sessions: original.sessions.filter(session => session.ownerId === original.ownerId),
    attempts: original.attempts.filter(attempt => attempt.ownerId === original.ownerId) };
  const selected = calendarRange(day, period, offset);
  const range = { from: selected.from, to: selected.to > day ? day : selected.to };
  const previous = calendarRange(day, period, offset - 1);
  const comparisonDays = Math.min(duration(range), duration(previous));
  const currentComparison = { from: range.from, to: shiftDate(range.from, comparisonDays - 1) };
  const previousComparison = { from: previous.from, to: shiftDate(previous.from, comparisonDays - 1) };
  const currentStats = stats(state, range.from, range.to, gymId);
  const comparableStats = currentComparison.to === range.to ? currentStats : stats(state, currentComparison.from, currentComparison.to, gymId);
  const previousStats = stats(state, previousComparison.from, previousComparison.to, gymId);
  const previousMetrics = metrics(previousStats);
  const canCompare = !!comparableStats.sessions && !!previousStats.sessions;
  const rows = metrics(comparableStats).map((metric, index) => {
    const earlier = previousMetrics[index];
    const missingTime = index === 1 && (comparableStats.missingDuration > 0 || previousStats.missingDuration > 0);
    const delta = canCompare && !missingTime && metric.value !== null && earlier.value !== null ? metric.value - earlier.value : null;
    return { label: metric.label, current: reportMetricLabel(metric), previous: reportMetricLabel(earlier),
      delta: delta === null ? '—' : (delta > 0 ? '+' : '') + delta + (metric.unit === '%' ? ' 个百分点' : ' ' + metric.unit) };
  });

  const sessions = new Map(state.sessions.filter(s => s.sessionDate >= range.from && s.sessionDate <= range.to
    && (!gymId || s.gymId === gymId)).map(s => [s._id, s]));
  const byDate = new Map<string, number>();
  for (const session of sessions.values()) byDate.set(session.sessionDate, (byDate.get(session.sessionDate) || 0) + 1);
  const activity = period === 'week'
    ? Array.from({ length: duration(range) }, (_, index) => {
      const date = shiftDate(range.from, index);
      return { label: shortDay(date), count: byDate.get(date) || 0 };
    })
    : currentStats.weeks.map(week => ({ label: shortDay(week.week < range.from ? range.from : week.week), count: week.sessions }));
  const max = Math.max(1, ...activity.map(item => item.count));
  const plot = activity.map(item => ({ ...item, percent: Math.round(item.count / max * 100) }));

  const attempts = new Map(state.attempts.filter(a => sessions.has(a.sessionId)).map(a => [a._id, a]));
  const routeGoals = state.goals.filter(goal => goal.ownerId === state.ownerId && goal.route);
  const practice = { total: 0, met: 0, not_met: 0, not_practised: 0 };
  for (const goal of routeGoals) {
    const route = goal.route!;
    for (const check of route.checks) {
      const attempt = attempts.get(check.attemptId);
      if (!attempt || attempt.projectId !== route.projectId || check.sessionId !== attempt.sessionId) continue;
      practice[check.result]++;
      practice.total++;
    }
  }
  const gyms = new Map(state.gyms.filter(gym => gym.ownerId === state.ownerId).map(gym => [gym._id, gym]));
  const activeProjects = new Map((state.projects || []).filter(p => p.ownerId === state.ownerId
    && p.status !== 'archived' && gyms.has(p.gymId) && !gyms.get(p.gymId)?.archivedAt && (!gymId || p.gymId === gymId)).map(p => [p._id, p]));
  const pending = offset === 0 ? routeGoals.filter(goal => goal.status === 'active' && activeProjects.has(goal.route!.projectId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] : undefined;
  const next = pending ? { projectId: pending.route!.projectId, routeLabel: activeProjects.get(pending.route!.projectId)!.routeLabel,
    text: pending.text, metric: pending.metric || '' } : null;
  const card = { title: period === 'week' ? '训练周报' : '训练月报', dates: dateLabel(range),
    scope: gymId ? '单馆记录' : '全部岩馆', periodLabel: offset === 0 ? '本期截至今日' : '历史报告',
    tiles: metrics(currentStats), activityTitle: period === 'week' ? '每日训练次数' : '每周训练次数',
    plot, practice, missingDuration: currentStats.missingDuration,
    completion: { completed: currentStats.completed, known: currentStats.denominator, unknown: currentStats.unknown } };
  return { range, card, next, sessionCount: currentStats.sessions,
    hasEarlier: state.sessions.some(session => session.sessionDate < range.from && (!gymId || session.gymId === gymId)),
    comparison: { currentDates: dateLabel(currentComparison), previousDates: dateLabel(previousComparison),
      days: comparisonDays, canCompare, rows, previousSessions: previousStats.sessions,
      currentSessions: comparableStats.sessions,
      missingTime: comparableStats.missingDuration > 0 || previousStats.missingDuration > 0 } };
}

export type TrainingReport = ReturnType<typeof trainingReport>;
