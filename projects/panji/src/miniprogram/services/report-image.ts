import { reportMetricLabel } from '../../shared/training-report';
import type { TrainingReport } from '../../shared/training-report';

export const REPORT_IMAGE_WIDTH = 720;
export const REPORT_IMAGE_HEIGHT = 890;

type ReportCanvasContext = Pick<CanvasRenderingContext2D, 'fillStyle' | 'font' | 'textAlign' | 'textBaseline' | 'fillRect' | 'fillText'>;

export function drawReportImage(ctx: ReportCanvasContext, card: TrainingReport['card']): void {
  const ink = '#1b3830';
  const muted = '#536459';
  const accent = '#214f43';
  const write = (text: string, x: number, y: number, size: number, color: string, weight = 400, maxWidth = 624) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px sans-serif`;
    ctx.fillText(text, x, y, maxWidth);
  };
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f2f4ec';
  ctx.fillRect(0, 0, REPORT_IMAGE_WIDTH, REPORT_IMAGE_HEIGHT);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, REPORT_IMAGE_WIDTH, 184);
  write('攀迹', 42, 55, 24, '#d4e4d8', 600);
  write(card.title, 42, 115, 48, '#ffffff', 700);
  write(card.dates, 43, 151, 21, '#e4eee6', 400, 430);
  ctx.textAlign = 'right';
  write(card.scope, 678, 151, 20, '#d4e4d8');
  ctx.textAlign = 'left';

  card.tiles.forEach((tile, index) => {
    const x = 42 + (index % 2) * 322;
    const y = 206 + Math.floor(index / 2) * 106;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, 314, 94);
    write(tile.label, x + 19, y + 28, 19, muted);
    write(reportMetricLabel(tile), x + 19, y + 73, 36, ink, 650, 274);
  });
  const { completed, known, unknown } = card.completion;
  const results = known ? `${completed}/${known} 次已知结果完成` : '';
  const coverage = [results, unknown ? `${unknown} 次结果未知` : '',
    card.missingDuration ? `${card.missingDuration} 次时长未填` : ''].filter(Boolean).join(' · ');
  if (coverage) write(coverage, 43, 436, 18, muted);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(42, 458, 636, 248);
  write(card.activityTitle, 61, 497, 24, ink, 600);
  const baseline = 659;
  ctx.fillStyle = '#e4eae2';
  ctx.fillRect(62, baseline, 596, 1);
  const slot = 596 / card.plot.length;
  ctx.textAlign = 'center';
  card.plot.forEach((item, index) => {
    const center = 62 + slot * (index + 0.5);
    const height = item.count ? Math.max(6, Math.round(item.percent * 1.15)) : 2;
    ctx.fillStyle = item.count ? '#4d7d60' : '#d9e4da';
    ctx.fillRect(center - 14, baseline - height, 28, height);
    write(String(item.count), center, baseline - height - 9, 18, ink, 500, slot - 6);
    write(item.label, center, 686, 17, muted, 400, slot - 6);
  });
  ctx.textAlign = 'left';

  ctx.fillStyle = '#e0ebe0';
  ctx.fillRect(42, 726, 636, 104);
  write(`同线复练 · ${card.practice.total} 次核对`, 61, 767, 24, ink, 650);
  write(`达成 ${card.practice.met}  ·  未达成 ${card.practice.not_met}  ·  本次未练 ${card.practice.not_practised}`, 61, 807, 20, muted);
  write(card.periodLabel + ' · 按北京时间', 43, 868, 18, muted);
}

export async function renderReportImage(card: TrainingReport['card']): Promise<string> {
  const canvas = await new Promise<WechatMiniprogram.Canvas>((resolve, reject) => {
    wx.createSelectorQuery().select('#report-share-canvas').fields({ node: true }).exec(result => {
      const node = result?.[0]?.node as WechatMiniprogram.Canvas | undefined;
      if (node) resolve(node);
      else reject(new Error('暂未取得分享画布，请返回报告页重试'));
    });
  });
  canvas.width = REPORT_IMAGE_WIDTH;
  canvas.height = REPORT_IMAGE_HEIGHT;
  const context = canvas.getContext('2d') as ReportCanvasContext | null;
  if (!context) throw new Error('当前微信版本无法绘制分享图');
  drawReportImage(context, card);
  return new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas, fileType: 'png', width: REPORT_IMAGE_WIDTH, height: REPORT_IMAGE_HEIGHT,
      destWidth: REPORT_IMAGE_WIDTH, destHeight: REPORT_IMAGE_HEIGHT,
      success: result => resolve(result.tempFilePath), fail: reject,
    });
  });
}
