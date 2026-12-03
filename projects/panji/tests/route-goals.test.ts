import test from 'node:test';
import assert from 'node:assert/strict';
import { canCheckRouteGoal, DomainError, execute } from '../src/shared/domain';
import type { Attempt, Goal, Review, State } from '../src/shared/domain';
import { context, dispatch, fixture } from './fixtures';

const nextDay = { now: '2026-10-20T04:00:00.000Z' };
const rejected = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const goalDraft = { text: '练习蓝线第 4 个岩点', metric: '到第 4 个点后稳住 2 秒' };

function withRoute() {
  let state = fixture();
  state = dispatch(state, 'project.save', { gymId: state.gyms[0]._id, routeLabel: '蓝线' }).state;
  const projectId = state.projects![0]._id;
  const saved = dispatch(state, 'attempt.save', { ...state.attempts[0], id: state.attempts[0]._id, projectId, notes: '第 4 个点失稳' });
  const source = saved.value as Attempt;
  return { state: saved.state, projectId, source };
}

function startRouteGoal() {
  const { state, projectId, source } = withRoute();
  const saved = dispatch(state, 'goal.route.save', { ...goalDraft, projectId, sourceAttemptId: source._id });
  return { state: saved.state, projectId, source, goal: saved.value as Goal };
}

function nextTraining(state: State, projectId: string) {
  const saved = dispatch(state, 'session.save', { gymId: state.gyms[0]._id, sessionDate: '2026-10-20' }, nextDay).state;
  const sessionId = saved.sessions[saved.sessions.length - 1]._id;
  return { state: saved, sessionId, add: (current: State, routeId = projectId) => {
    const next = dispatch(current, 'attempt.save', { projectId: routeId, sessionId, routeLabel: '蓝线', result: 'failed' }, nextDay);
    return { state: next.state, attempt: next.value as Attempt };
  } };
}

test('复练目标要求同一个线路项目和核对标准，同一线路只有一个待核对目标', () => {
  const { state, projectId, source, goal } = startRouteGoal();
  assert.equal(goal.metric, goalDraft.metric);
  assert.deepEqual(goal.route, { projectId, sourceAttemptId: source._id, sourceSessionId: source.sessionId, checks: [] });
  assert.throws(() => dispatch(state, 'goal.route.save', { ...goalDraft, projectId, sourceAttemptId: source._id }), rejected('VERSION_CONFLICT'));
  assert.throws(() => dispatch(state, 'goal.route.save', { ...goalDraft, metric: '', projectId, sourceAttemptId: source._id }), rejected('VALIDATION_ERROR'));
  const other = dispatch(state, 'project.save', { gymId: state.gyms[0]._id, routeLabel: '蓝线' }).state;
  assert.throws(() => dispatch(other, 'goal.route.save', {
    ...goalDraft, projectId: other.projects![1]._id, sourceAttemptId: source._id,
  }), rejected('VALIDATION_ERROR'));
});

test('本次未练和未达成保留待复练状态，达成后关闭目标，保存重试不重复核对', () => {
  const { state, projectId, goal } = startRouteGoal();
  const training = nextTraining(state, projectId);
  let current = training.state;
  const checked: string[] = [];
  for (const result of ['not_practised', 'not_met', 'met'] as const) {
    const { state: afterAttempt, attempt } = training.add(current);
    checked.push(attempt._id);
    const command = { action: 'goal.route.check', data: { id: goal._id, attemptId: attempt._id, result }, requestId: 'check_' + result };
    current = execute(afterAttempt, command, context(nextDay)).state;
    assert.equal(current.goals[0].status, result === 'met' ? 'completed' : 'active');
    assert.equal(execute(current, command, context(nextDay)).state, current);
    assert.equal(current.attempts.find(a => a._id === attempt._id)?.result, 'failed');
    assert.throws(() => dispatch(current, command.action, command.data, nextDay), rejected('VALIDATION_ERROR'));
  }
  assert.deepEqual(current.goals[0].route?.checks.map(check => check.attemptId), checked);
  assert.deepEqual(current.goals[0].route?.checks.map(check => check.result), ['not_practised', 'not_met', 'met']);
  assert.equal(current.goals[0].followupSessionId, training.sessionId);
});

test('跨线、原训练、过期日期和已归档项目无法核对线路目标', () => {
  const { state, projectId, source, goal } = startRouteGoal();
  assert.equal(canCheckRouteGoal(state, goal, source), false);
  const check = (s: State, a: Attempt) => dispatch(s, 'goal.route.check', { id: goal._id, attemptId: a._id, result: 'met' }, nextDay);
  assert.throws(() => check(state, source), rejected('VALIDATION_ERROR'));
  const other = dispatch(state, 'project.save', { gymId: state.gyms[0]._id, routeLabel: '蓝线' }).state;
  const training = nextTraining(other, projectId);
  const wrong = training.add(training.state, other.projects![1]._id);
  assert.throws(() => check(wrong.state, wrong.attempt), rejected('VALIDATION_ERROR'));
  const right = training.add(wrong.state);
  const oldDate = { ...right.state, sessions: right.state.sessions.map(s => s._id === training.sessionId ? { ...s, sessionDate: '2026-10-18' } : s) };
  assert.throws(() => check(oldDate, right.attempt), rejected('VALIDATION_ERROR'));
  const archived = dispatch(right.state, 'project.status', { id: projectId, status: 'archived' }, nextDay).state;
  assert.throws(() => check(archived, right.attempt), rejected('VALIDATION_ERROR'));
  const removed = dispatch(archived, 'project.delete', { id: projectId }, nextDay).state;
  assert.equal(removed.goals[0].status, 'cancelled');
  assert.equal(removed.attempts.some(a => a._id === right.attempt._id), true);
});

test('尝试改关联或删除核对训练时移除结果，保留其余结果供继续复练', () => {
  const { state, projectId, goal } = startRouteGoal();
  const training = nextTraining(state, projectId);
  const first = training.add(training.state);
  const failed = dispatch(first.state, 'goal.route.check', { id: goal._id, attemptId: first.attempt._id, result: 'not_met' }, nextDay).state;
  const second = training.add(failed);
  const passed = dispatch(second.state, 'goal.route.check', { id: goal._id, attemptId: second.attempt._id, result: 'met' }, nextDay).state;
  const unlinked = dispatch(passed, 'attempt.save', { ...second.attempt, id: second.attempt._id, projectId: '' }, nextDay).state;
  assert.equal(unlinked.goals[0].status, 'active');
  assert.deepEqual(unlinked.goals[0].route?.checks.map(x => x.attemptId), [first.attempt._id]);
  const deleted = dispatch(unlinked, 'session.delete', { id: training.sessionId }, nextDay).state;
  assert.deepEqual(deleted.goals[0].route?.checks, []);
  assert.equal(deleted.goals[0].followupSessionId, null);
});

test('复盘采纳时保留核对方式和追问，删除来源训练时清除派生文字', () => {
  const { state, projectId, source } = withRoute();
  const date = state.sessions.find(s => s._id === source.sessionId)!.sessionDate;
  const reviewed = dispatch(state, 'review.create', { mode: 'rule', from: date, to: date });
  const review = reviewed.value as Review;
  const suggestion = review.output!.actions[0];
  const accepted = dispatch(reviewed.state, 'goal.route.save', {
    ...suggestion, reviewId: review._id, projectId, sourceAttemptId: source._id,
  }).state;
  assert.equal(accepted.goals[0].metric, suggestion.metric);
  assert.equal(accepted.goals[0].followupQuestion, suggestion.followupQuestion);
  const removed = dispatch(accepted, 'session.delete', { id: source.sessionId }).state;
  assert.equal(removed.goals[0].status, 'cancelled');
  assert.equal(removed.goals[0].metric, undefined);
  assert.equal(removed.goals[0].followupQuestion, undefined);
});

test('旧目标依然接受整次训练的结果，线路目标只接受指定尝试', () => {
  const { state, projectId, goal } = startRouteGoal();
  const training = nextTraining(state, projectId);
  const added = dispatch(training.state, 'goal.save', { text: '记录休息间隔' });
  const oldId = (added.value as Goal)._id;
  const legacy = dispatch(added.state, 'goal.followup', { id: oldId, sessionId: training.sessionId, status: 'skipped' }, nextDay).state;
  assert.equal(legacy.goals.find(g => g._id === oldId)?.status, 'skipped');
  assert.throws(() => dispatch(legacy, 'goal.followup', {
    id: goal._id, sessionId: training.sessionId, status: 'completed',
  }, nextDay), rejected('VALIDATION_ERROR'));
});
