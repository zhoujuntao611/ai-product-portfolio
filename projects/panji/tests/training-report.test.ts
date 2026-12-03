import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, todayShanghai } from '../src/shared/domain';
import type { State, Goal, Result } from '../src/shared/domain';
import { trainingReport } from '../src/shared/training-report';
import { dispatch } from './fixtures';

function fixture() {
  let state = dispatch(emptyState('alice'), 'privacy.set', { privacy: true }).state;
  state = dispatch(state, 'gym.save', { name: '合成岩馆甲', gradeSystem: 'V 等级' }).state;
  state = dispatch(state, 'gym.save', { name: '合成岩馆乙', gradeSystem: '颜色等级' }).state;
  return state;
}

function addSession(state: State, date: string, minutes: number | null, gymId = state.gyms[0]._id) {
  const saved = dispatch(state, 'session.save', { gymId, sessionDate: date, durationMinutes: minutes }, { now: date + 'T08:00:00.000Z' }).state;
  return { state: saved, sessionId: saved.sessions[saved.sessions.length - 1]._id };
}

test('自然周使用北京时间，跨年时保留本周范围和上周相同天数', () => {
  const today = todayShanghai('2026-12-31T16:05:00.000Z');
  let state = fixture();
  state = addSession(state, '2026-12-23', 15).state;
  state = addSession(state, '2026-12-27', 20).state;
  state = addSession(state, '2026-12-28', 30).state;
  state = addSession(state, '2027-01-01', 45).state;
  state = addSession(state, '2027-01-02', 60).state;
  const report = trainingReport(state, today, 'week');
  assert.deepEqual(report.range, { from: '2026-12-28', to: '2027-01-01' });
  assert.deepEqual(report.card.plot.map(point => point.count), [1, 0, 0, 0, 1]);
  assert.equal(report.comparison.previousDates, '2026-12-21 至 2026-12-25');
  assert.equal(report.comparison.days, 5);
  assert.equal(report.comparison.rows[0].delta, '+1 次');
});

test('历史自然月统计完整月，闰年短月对比单独截取相同天数', () => {
  let state = fixture();
  for (const date of ['2024-02-29', '2024-03-29', '2024-03-30', '2024-03-31', '2024-04-01']) {
    state = addSession(state, date, 40).state;
  }
  const march = trainingReport(state, '2024-04-01', 'month', -1);
  assert.deepEqual(march.range, { from: '2024-03-01', to: '2024-03-31' });
  assert.equal(march.sessionCount, 3);
  assert.equal(march.card.plot.reduce((total, item) => total + item.count, 0), 3);
  assert.equal(march.comparison.currentDates, '2024-03-01 至 2024-03-29');
  assert.equal(march.comparison.previousDates, '2024-02-01 至 2024-02-29');
  assert.equal(march.comparison.rows[0].current, '1 次');
  assert.equal(march.comparison.rows[0].delta, '0 次');
  assert.equal(march.next, null);
});

test('时长缺失不当成零，完成率排除未知结果，按岩馆筛选两期', () => {
  let state = fixture();
  const gymId = state.gyms[0]._id;
  const earlier = addSession(state, '2026-11-23', 45);
  state = dispatch(earlier.state, 'attempt.save', { sessionId: earlier.sessionId, routeLabel: '合成旧线', result: 'completed' }).state;
  state = addSession(state, '2026-11-30', 60, state.gyms[1]._id).state;
  const current = addSession(state, '2026-12-02', null);
  state = current.state;
  for (const result of ['completed', 'failed', 'unknown'] as Result[]) {
    state = dispatch(state, 'attempt.save', { sessionId: current.sessionId, routeLabel: '合成测试线', result }).state;
  }
  const report = trainingReport(state, '2026-12-02', 'week', 0, gymId);
  assert.equal(report.sessionCount, 1);
  assert.equal(report.card.tiles[1].value, null);
  assert.deepEqual(report.card.completion, { completed: 1, known: 2, unknown: 1 });
  assert.equal(report.comparison.rows[1].delta, '—');
  assert.equal(report.comparison.rows[3].delta, '-50 个百分点');
  assert.equal(report.card.scope, '单馆记录');
});

test('复练按实际尝试日期计入报告，下一次待练可打开原线路，分享数据移除私密内容', () => {
  let state = fixture();
  const gymId = state.gyms[0]._id;
  const project = dispatch(state, 'project.save', { gymId, routeLabel: '合成私人路线' }).state;
  const projectId = project.projects![0]._id;
  const source = addSession(project, '2026-10-18', 30);
  state = dispatch(source.state, 'attempt.save', { sessionId: source.sessionId, projectId, routeLabel: '合成私人路线', result: 'failed' }).state;
  const goal = dispatch(state, 'goal.route.save', { text: '私人目标', metric: '私人标准', projectId, sourceAttemptId: state.attempts[0]._id });
  const created = goal.value as Goal;
  const attemptSession = addSession(goal.state, '2026-10-25', 35);
  state = dispatch(attemptSession.state, 'attempt.save', { sessionId: attemptSession.sessionId,
    projectId, routeLabel: '合成私人路线', result: 'failed', notes: '私人备注' }, { now: '2026-10-25T10:00:00Z' }).state;
  const attempt = state.attempts[state.attempts.length - 1];
  state = dispatch(state, 'goal.route.check', { id: created._id, attemptId: attempt._id, result: 'not_practised' },
    { now: '2026-11-02T08:00:00Z' }).state;
  const october = trainingReport(state, '2026-11-02', 'month', -1);
  const november = trainingReport(state, '2026-11-02', 'month');
  assert.deepEqual(october.card.practice, { total: 1, met: 0, not_met: 0, not_practised: 1 });
  assert.equal(november.card.practice.total, 0);
  assert.equal(november.next?.projectId, projectId);
  assert.equal(november.next?.metric, '私人标准');
  assert.equal(trainingReport(state, '2026-11-02', 'month', -1, state.gyms[1]._id).card.practice.total, 0);
  assert.doesNotMatch(JSON.stringify(october.card), /私人|合成岩馆/);
});

test('首期和空期以实际记录呈现，不虚构上期增幅或下一期', () => {
  const empty = trainingReport(fixture(), '2026-12-02', 'month');
  assert.equal(empty.sessionCount, 0);
  assert.equal(empty.hasEarlier, false);
  const first = trainingReport(addSession(fixture(), '2026-12-01', 45).state, '2026-12-02', 'month');
  assert.equal(first.comparison.canCompare, false);
  assert.equal(first.comparison.previousSessions, 0);
  assert.equal(first.comparison.rows[0].delta, '—');
});
