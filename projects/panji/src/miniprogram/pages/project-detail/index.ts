import { load, current, command, notify, toast, confirm, id, resultLabels } from '../../services/store';
import { projectHistory, projectSummaries, routeGoalResultLabels } from '../../../shared/projects';
import { Goal, todayShanghai } from '../../../shared/domain';
import { reviewMarkers } from '../../../shared/video-review';

Page({
  projectId: '', requestId: id(), goalRequestId: id(),
  data: { loading: true, error: '', project: null as any, history: [] as any[], formOpen: false, busy: false,
    form: { routeLabel: '', gradeLabel: '', notes: '' }, activeGoal: null as Goal | null,
    goalFormOpen: false, goalDraft: { text: '', metric: '', sourceAttemptId: '' },
    reference: null as { sessionId: string; attemptId: string; label: string; notes: string } | null,
    referenceClips: [] as { id: string; label: string; markerId: string }[],
    recentChecks: [] as { attemptId: string; sessionId: string; label: string; resultLabel: string }[] },
  onLoad(query: Record<string, string>) { this.projectId = query.id || ''; },
  async onShow() { await this.reload(); },
  async reload() {
    this.setData({ loading: true, error: '' });
    try { const state = await load(); const project = projectSummaries(state).find(p => p._id === this.projectId);
      if (!project) throw new Error('这条线路项目不存在或已删除，原有训练和视频仍保留。');
      const history = projectHistory(state, this.projectId).map(h => ({ ...h,
        attempts: h.attempts.map(a => ({ ...a, resultLabel: resultLabels[a.result] })) }));
      const goals = state.goals.filter(g => g.ownerId === state.ownerId && g.route?.projectId === project._id);
      const activeGoal = goals.find(g => g.status === 'active') || null;
      const referenceId = activeGoal?.route?.sourceAttemptId || this.data.goalDraft.sourceAttemptId || project.lastAttemptId;
      const source = history.find(entry => entry.attempts.some(a => a._id === referenceId));
      const attempt = source?.attempts.find(a => a._id === referenceId);
      const reference = source && attempt ? {
        sessionId: source.sessionId, attemptId: attempt._id, label: `${source.session.sessionDate} · 第 ${attempt.ordinal} 把`, notes: attempt.notes,
      } : null;
      const referenceClips = state.videos.filter(v => v.ownerId === state.ownerId && v.status === 'ready'
        && v.sessionId === reference?.sessionId && v.attemptId === reference?.attemptId).map((v, index) => {
          const marker = reviewMarkers(v)[0];
          return { id: v._id, label: marker ? `片段 ${index + 1} · ${marker.timeLabel} ${marker.note}` : `回看片段 ${index + 1}`, markerId: marker?.id || '' };
        });
      const recentChecks = goals.flatMap(g => (g.route?.checks || []).map(check => ({ ...check, goalText: g.text })))
        .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt)).slice(0, 3).map(check => ({
          attemptId: check.attemptId, sessionId: check.sessionId, resultLabel: routeGoalResultLabels[check.result],
          label: `${state.sessions.find(s => s._id === check.sessionId)?.sessionDate || '训练已删除'} · ${check.goalText}`,
        }));
      this.setData({ project, history, activeGoal, reference, referenceClips, recentChecks });
    } catch (e) { this.setData({ error: (e as Error).message, project: null }); }
    finally { this.setData({ loading: false }); }
  },
  edit() { const p = this.data.project; if (!p) return; this.requestId = id();
    this.setData({ formOpen: true, form: { routeLabel: p.routeLabel, gradeLabel: p.gradeLabel, notes: p.notes } },
    () => wx.pageScrollTo({ selector: '#project-edit', duration: 250 })); },
  close() { if (!this.data.busy) this.setData({ formOpen: false }); },
  field(e: any) { this.requestId = id(); this.setData({ [`form.${e.currentTarget.dataset.field}`]: e.detail.value }); },
  async save() {
    if (this.data.busy || !this.data.project) return; this.setData({ busy: true });
    try { await command('project.save', { ...this.data.form, id: this.projectId, gymId: this.data.project.gymId }, this.requestId);
      this.setData({ formOpen: false }); await this.reload(); toast('项目已更新');
    } catch (e) { notify(e); } finally { this.setData({ busy: false }); }
  },
  async status() {
    if (this.data.busy) return;
    try { const choice = await wx.showActionSheet({ itemList: ['下次继续', '标为已完成', '归档这条线'] });
      const status = ['active', 'completed', 'archived'][choice.tapIndex]; if (!status) return;
      this.setData({ busy: true }); await command('project.status', { id: this.projectId, status }); await this.reload(); toast('状态已更新');
    } catch (e) { notify(e); } finally { this.setData({ busy: false }); }
  },
  openGoal() {
    if (!this.data.project?.lastAttemptId || this.data.activeGoal || this.data.project.status === 'archived') return;
    this.goalRequestId = id();
    this.setData({ goalFormOpen: true, goalDraft: { text: '', metric: '', sourceAttemptId: this.data.project.lastAttemptId } });
  },
  closeGoal() {
    if (!this.data.busy) this.setData({ goalFormOpen: false, goalDraft: { text: '', metric: '', sourceAttemptId: '' } });
  },
  goalField(e: any) {
    const field = e.currentTarget.dataset.field;
    if (field !== 'text' && field !== 'metric') return;
    this.goalRequestId = id(); this.setData({ [`goalDraft.${field}`]: e.detail.value });
  },
  async saveGoal() {
    if (this.data.busy || !this.data.goalFormOpen) return;
    this.setData({ busy: true });
    try {
      await command('goal.route.save', { ...this.data.goalDraft, projectId: this.projectId }, this.goalRequestId);
      this.setData({ goalFormOpen: false, goalDraft: { text: '', metric: '', sourceAttemptId: '' } });
      await this.reload(); toast('复练目标已保存');
    } catch (e) { notify(e); } finally { this.setData({ busy: false }); }
  },
  async cancelGoal() {
    if (this.data.busy || !this.data.activeGoal) return;
    const goalId = this.data.activeGoal._id;
    this.setData({ busy: true });
    try {
      if (!(await confirm('取消这条复练目标？', '已记下的核对结果仍可回看。', '取消目标'))) return;
      await command('goal.followup', { id: goalId, status: 'cancelled' });
      await this.reload();
    } catch (e) { notify(e); } finally { this.setData({ busy: false }); }
  },
  async record(e?: any) {
    const project = this.data.project; if (!project || project.status === 'archived') return;
    try {
      const goal = e?.currentTarget?.dataset?.followup ? this.data.activeGoal : null;
      const sessions = current().sessions.filter(s => s.gymId === project.gymId &&
        (!goal || (s._id !== goal.route?.sourceSessionId && s.sessionDate >= todayShanghai(goal.createdAt))))
        .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate) || b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
      const gym = current().gyms.find(g => g._id === project.gymId);
      if (gym?.archivedAt) { toast('请先到我的岩馆恢复这家岩馆'); return; }
      const choice = await wx.showActionSheet({ itemList: ['新建一次训练', ...sessions.map(s => s.sessionDate + ' · ' + (s.trainingNotes.slice(0, 12) || '已有训练'))] });
      if (choice.tapIndex === 0) wx.navigateTo({ url: '/pages/session-edit/index?gymId=' + project.gymId + '&projectId=' + project._id });
      else { const session = sessions[choice.tapIndex - 1]; if (session) wx.navigateTo({ url: '/pages/session-detail/index?id=' + session._id + '&projectId=' + project._id }); }
    } catch (e) { notify(e); }
  },
  openSession(e: any) { wx.navigateTo({ url: '/pages/session-detail/index?id=' + e.currentTarget.dataset.id }); },
  openAttempt(e: any) {
    const { session, attempt } = e.currentTarget.dataset;
    wx.navigateTo({ url: '/pages/session-detail/index?id=' + encodeURIComponent(session) + '&focusAttemptId=' + encodeURIComponent(attempt) });
  },
  openClip(e: any) {
    const { id, marker } = e.currentTarget.dataset;
    const reference = this.data.reference;
    if (!reference || !this.data.referenceClips.some(clip => clip.id === id)) return;
    wx.navigateTo({ url: '/pages/videos/index?sessionId=' + encodeURIComponent(reference.sessionId)
      + '&projectId=' + encodeURIComponent(this.projectId) + '&videoId=' + encodeURIComponent(id)
      + (marker ? '&markerId=' + encodeURIComponent(marker) : '') });
  },
  videos() { wx.navigateTo({ url: '/pages/videos/index?projectId=' + this.projectId }); },
  async remove() {
    if (this.data.busy) return;
    try { if (!(await confirm('删除这条线路项目？', '项目名称和卡点笔记将删除。原有训练、尝试和视频保留，并解除项目关联；此操作无法撤销。', '删除项目'))) return;
      this.setData({ busy: true }); await command('project.delete', { id: this.projectId }); toast('项目已删除'); wx.navigateBack();
    } catch (e) { notify(e); } finally { this.setData({ busy: false }); }
  },
});
