import { current, load, notify, today } from '../../services/store';
import { renderReportImage } from '../../services/report-image';
import { trainingReport } from '../../../shared/training-report';
import type { ReportPeriod, TrainingReport } from '../../../shared/training-report';

Page({
  requestedGymId: '',
  visible: false,
  data: {
    period: 'week' as ReportPeriod, offset: 0, gymIndex: 0,
    gyms: [{ _id: '', name: '全部岩馆' }], report: null as TrainingReport | null,
    loading: true, error: '', sharing: false,
  },
  onLoad(query: Record<string, string>) { this.requestedGymId = query.gymId || ''; },
  async onShow() { this.visible = true; await this.reload(); },
  onHide() { this.visible = false; },
  onUnload() { this.visible = false; },
  async reload() {
    this.setData({ loading: true, error: '' });
    try {
      const state = await load();
      if (!this.visible) return;
      const previousId = this.requestedGymId || this.data.gyms[this.data.gymIndex]?._id || '';
      this.requestedGymId = '';
      const gyms = [{ _id: '', name: '全部岩馆' }, ...state.gyms.filter(gym => gym.ownerId === state.ownerId)
        .map(({ _id, name }) => ({ _id, name }))];
      this.setData({ gyms, gymIndex: Math.max(0, gyms.findIndex(gym => gym._id === previousId)) });
      this.calculate();
    } catch (error) {
      this.setData({ error: (error as Error).message || '暂时无法读取训练记录', report: null });
    } finally { this.setData({ loading: false }); }
  },
  calculate() {
    const { period, offset, gyms, gymIndex } = this.data;
    this.setData({ report: trainingReport(current(), today(), period, offset, gyms[gymIndex]?._id || '') });
  },
  setPeriod(event: any) {
    const period = event.currentTarget.dataset.period;
    if ((period !== 'week' && period !== 'month') || !this.data.report || this.data.loading || this.data.sharing) return;
    this.setData({ period, offset: 0 }); this.calculate();
  },
  move(event: any) {
    const step = Number(event.currentTarget.dataset.step);
    const { offset, report, loading, sharing } = this.data;
    if (!report || loading || sharing || (step !== -1 && step !== 1)) return;
    if ((step === -1 && !report.hasEarlier) || (step === 1 && !offset)) return;
    this.setData({ offset: offset + step }); this.calculate();
  },
  setGym(event: any) {
    const gymIndex = Number(event.detail.value);
    if (!this.data.gyms[gymIndex] || !this.data.report || this.data.loading || this.data.sharing) return;
    this.setData({ gymIndex, offset: 0 }); this.calculate();
  },
  record() { wx.switchTab({ url: '/pages/records/index' }); },
  openGoal() {
    const projectId = this.data.report?.next?.projectId;
    if (projectId) wx.navigateTo({ url: '/pages/project-detail/index?id=' + encodeURIComponent(projectId) });
  },
  async share() {
    const report = this.data.report;
    if (!report?.sessionCount || this.data.loading || this.data.sharing) return;
    this.setData({ sharing: true });
    try {
      const path = await renderReportImage(report.card);
      if (!this.visible) return;
      if (typeof wx.showShareImageMenu === 'function') {
        try { await wx.showShareImageMenu({ path }); return; }
        catch (error) {
          if (/cancel/i.test((error as WechatMiniprogram.GeneralCallbackResult)?.errMsg || String(error))) return;
        }
      }
      await wx.previewImage({ urls: [path], current: path });
    } catch (error) { if (this.visible) notify(error); }
    finally { this.setData({ sharing: false }); }
  },
});
