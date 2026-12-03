(() => {
  const report = window.profitReport;
  if (!report) return;
  const body = document.querySelector('#step-body');
  const sourceDialog = document.querySelector('#source-dialog');
  const reportMarkup = body.innerHTML;
  const phaseButtons = [...document.querySelectorAll('[data-step]')];
  const [revenue, profit, cash, receivables] = report.metrics;
  const columns = ['current', 'previous'];
  const state = { step: 0, amounts: null, practice: false, confirmed: false, period: 'current' };
  const escape = value => String(value).replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function cents(value) {
    if (!/^-?\d+\.\d{2}$/.test(value)) throw new TypeError('金额需要精确到分');
    return BigInt(value.replace('.', ''));
  }

  function yuan(value) {
    const exact = typeof value === 'bigint' ? value : cents(value);
    const magnitude = exact < 0n ? -exact : exact;
    return (exact < 0n ? '−' : '') + (magnitude / 100n).toLocaleString('zh-CN') +
      '.' + (magnitude % 100n).toString().padStart(2, '0');
  }

  const inBillions = value => Number(value) / 1e10;
  const billions = (value, digits = 2) => inBillions(value).toLocaleString('zh-CN', {
    minimumFractionDigits: digits, maximumFractionDigits: digits
  });
  const pct = (current, previous) => {
    const value = Number(current - previous) / Number(previous) * 100;
    return (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value).toFixed(2) + '%';
  };

  function matches() {
    return report.metrics.reduce((total, metric) =>
      total + columns.filter(column => state.amounts[metric.key][column] === metric[column]).length, 0);
  }

  function start(practice) {
    state.amounts = Object.fromEntries(report.metrics.map(metric => [
      metric.key, { current: metric.current, previous: metric.previous }
    ]));
    state.practice = practice;
    state.confirmed = false;
    state.period = 'current';
    if (practice) [state.amounts[profit.key].current, state.amounts[profit.key].previous] = report.parentProfit;
    navigate(1);
  }

  function navigate(step) {
    if (step > 0 && !state.amounts) return;
    if (step > 1 && !state.confirmed) return;
    state.step = step;
    render();
    document.querySelector('#desk').scrollIntoView({ block: 'start', behavior: 'instant' });
    body.querySelector('h2').focus({ preventScroll: true });
  }

  function reconciliation(period) {
    const startValue = cents(state.amounts[profit.key][period]);
    const endValue = cents(state.amounts[cash.key][period]);
    let subtotal = startValue;
    const items = [{ ...profit, short: '净利润', value: startValue, before: 0n, after: startValue, kind: 'total' }];
    for (const row of report.rows) {
      const adjustment = cents(row[period]);
      const before = subtotal;
      subtotal += adjustment;
      items.push({ ...row, value: adjustment, before, after: subtotal, kind: adjustment >= 0n ? 'plus' : 'minus' });
    }
    items.push({ ...cash, short: '经营现金流', value: endValue, before: 0n, after: endValue, kind: 'total' });
    return { items, subtotal, endValue, residual: endValue - subtotal };
  }

  function markUpVerify() {
    const score = matches();
    const message = score < 8
      ? '<div class="note-box warning" role="status"><strong>发现 2 处口径错误。</strong> 待核对金额取自归母净利润行。打开第 113 页，对照合并净利润一行。</div>'
      : state.practice
        ? '<div class="note-box success" role="status"><strong>已按原页修正。</strong> 8 项金额一致，修正前为 6 项。</div>'
        : '';
    return '<h2 tabindex="-1">确认主体、期间与合并口径</h2>' +
      '<p class="desk-description">格力电器 · 2024 年报。金额为人民币元，应收账款使用期末账面净额。</p>' +
      message + '<div class="table-area" role="region" aria-label="待核对的报表金额，可横向滚动" tabindex="0">' +
      '<table class="amount-table"><thead><tr><th scope="col">指标</th><th class="number" scope="col">2024 年</th><th class="number" scope="col">2023 年</th><th scope="col">引用</th></tr></thead><tbody>' +
      report.metrics.map((metric, index) => {
        const mismatch = columns.some(column => state.amounts[metric.key][column] !== metric[column]);
        return '<tr' + (mismatch ? ' class="mismatch"' : '') + '><th scope="row">' + escape(metric.label) +
          '<small>' + escape(mismatch ? '当前填入归母金额' : metric.section) + '</small></th>' +
          columns.map(column => '<td class="number">' + yuan(state.amounts[metric.key][column]) + '</td>').join('') +
          '<td class="page-cell"><button type="button" class="cash-button text" data-source="metric-' + index +
          '" aria-label="在 PDF 第 ' + metric.page + ' 页核对' + metric.label + '">第 ' + metric.page + ' 页</button></td></tr>';
      }).join('') +
      '</tbody></table></div><div class="desk-actions"><button class="cash-button accent" type="button" data-action="confirm"' +
      (score < 8 ? ' disabled' : '') + '>确认口径并计算</button><button class="cash-button quiet" type="button" data-action="reset">重新选年报</button></div>';
  }

  function chart(result) {
    const rangeValues = result.items.flatMap(row => [inBillions(row.before), inBillions(row.after)]);
    const min = Math.min(0, Math.floor(Math.min(...rangeValues) / 100) * 100);
    const max = Math.max(100, Math.ceil(Math.max(...rangeValues) / 100) * 100);
    const position = amount => 100 * (max - amount) / (max - min);
    const ticks = Array.from({ length: (max - min) / 100 + 1 }, (_, i) => max - i * 100);
    return '<div class="chart-frame"><div class="chart-viewport" role="region" aria-label="瀑布图，可横向滚动" tabindex="0">' +
      '<div class="waterfall"><div class="axis" aria-hidden="true">' +
      ticks.map(tick => '<span style="top:' + position(tick) + '%">' + tick + '</span>').join('') +
      '</div><div class="waterfall-plot" style="--count:' + result.items.length + '">' +
      '<div class="chart-grid" aria-hidden="true">' + ticks.map(tick => '<div class="chart-rule" style="top:' + position(tick) + '%"></div>').join('') + '</div>' +
      result.items.map((row, index) => {
        const a = position(inBillions(row.before)), b = position(inBillions(row.after));
        const sign = row.kind === 'plus' && row.value > 0n ? '+' : '';
        const source = index === 0 ? 'metric-1' : index === result.items.length - 1 ? 'metric-2' : 'row-' + (index - 1);
        return '<button type="button" class="bar-column" data-source="' + source + '" aria-label="' +
          escape(row.label + '，' + sign + billions(row.value) + ' 亿元，查看第 ' + row.page + ' 页') +
          '"><span class="bar-track" style="--start:' + Math.min(a,b) + '%;--length:' + Math.abs(a-b) + '%">' +
          '<span class="bar-fill ' + row.kind + '"></span><span class="bar-value">' + sign + billions(row.value, 1) +
          '</span></span><span class="bar-label">' + escape(row.short) + '</span></button>';
      }).join('') +
      '</div></div></div><p class="chart-result"><strong' + (result.residual ? ' class="unreconciled"' : '') +
      '>' + (result.residual ? '差额待核对' : '调节表已对平') + '</strong>　加总 ' + billions(result.subtotal) +
      ' 亿元 · 未解释差额 ' + yuan(result.residual) + ' 元</p></div>';
  }

  function markUpAnalysis() {
    const result = reconciliation(state.period);
    const profitChange = pct(cents(profit.current), cents(profit.previous));
    const cashChange = pct(cents(cash.current), cents(cash.previous));
    return '<h2 tabindex="-1">查证利润与经营现金流的差异</h2>' +
      '<p class="desk-description">2024 年合并净利润同比 ' + profitChange + '，经营现金流净额同比 ' + cashChange +
      '。点击任一柱子回看对应原页。</p><div class="chart-summary"><div><h3>净利润到经营现金流</h3><p>14 项调整 · 金额展示为亿元</p></div>' +
      '<div class="year-choice" role="group" aria-label="现金流调节年度">' +
      columns.map(column => '<button type="button" data-year="' + column + '" aria-pressed="' +
        (state.period === column) + '">' + (column === 'current' ? report.year : report.previous) + ' 年</button>').join('') +
      '</div></div>' + chart(result) +
      '<div class="proof-grid"><article><h3>报表怎么调平</h3><p>先查现金流量表补充资料，再按原始金额逐项相加。图中小数仅用于展示。</p>' +
      '<button type="button" class="cash-button text" data-source="row-11">看经营性应收调节</button></article>' +
      '<article><h3>管理层如何解释</h3><p>报告将经营现金流同比变动归因于渠道模式及市场变化等因素。</p>' +
      '<button type="button" class="cash-button text" data-source="management">看管理层原文</button></article>' +
      '<article><h3>还有什么待查</h3><p>营业收入下滑时，应收账款净额上升。下一步核对应收账龄与客户构成。</p>' +
      '<button type="button" class="cash-button text" data-source="receivables">看应收账款附注</button></article></div>' +
      '<div class="desk-actions"><button class="cash-button accent" type="button" data-action="report">查看导出记录</button><button class="cash-button quiet" type="button" data-action="review">返回核对金额</button></div>';
  }

  function markUpExport() {
    const year = state.period === 'current' ? report.year : report.previous;
    const result = reconciliation(state.period);
    return '<h2 tabindex="-1">导出这次核对</h2><p class="desk-description">下载 Markdown，继续在笔记或研究文档里引用这次核对。</p>' +
      '<div class="export-sheet"><strong>格力电器 2024 年报 · 现金流核对记录</strong><dl><dt>来源</dt><dd>合并财务报表与原文页码</dd>' +
      '<dt>调节年度</dt><dd>' + year + ' 年 · 14 项调节金额</dd><dt>勾稽差额</dt><dd>' + yuan(result.residual) +
      ' 元</dd><dt>查证线索</dt><dd>管理层解释、应收附注及待核问题</dd>' +
      (state.practice ? '<dt>口径修正</dt><dd>按第 113 页恢复合并净利润，6/8 至 8/8</dd>' : '') +
      '</dl></div><div class="desk-actions"><button class="cash-button accent" type="button" data-action="download">下载核对记录</button>' +
      '<button class="cash-button quiet" type="button" data-action="analysis">回看调节图</button>' +
      '<button class="cash-button quiet" type="button" data-action="reset">开始一次新核对</button></div><p id="export-notice" role="status"></p>';
  }

  function render() {
    const titles = ['从同一份年报开始', '先确认报表口径', '逐项查证现金流差额', '把核对结果带走'];
    document.querySelector('.desk-heading h2').textContent = titles[state.step];
    phaseButtons.forEach((button, index) => {
      button.disabled = index === 1 ? !state.amounts : index > 1 && !state.confirmed;
      if (index === state.step) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    const views = [() => reportMarkup, markUpVerify, markUpAnalysis, markUpExport];
    body.innerHTML = views[state.step]();
    for (const button of body.querySelectorAll('[data-action="start"],[data-action="practice"]')) button.disabled = false;
  }

  function showSource(id) {
    const [kind, rawIndex] = id.split('-');
    const index = Number(rawIndex);
    const row = kind === 'metric' ? report.metrics[index] : kind === 'row' ? report.rows[index] : null;
    const page = row?.page ?? (id === 'management' ? 35 : 157);
    const title = row?.label ?? (id === 'management' ? '管理层讨论与分析' : '应收账款附注');
    const lead = row?.original_label ?? '现金流量表补充资料';
    const sourceQuote = row
      ? '<p>' + escape(lead) + '</p><div class="table-area" role="region" aria-label="原文金额，可横向滚动" tabindex="0">' +
        '<table class="amount-table"><thead><tr><th scope="col">原文项目</th><th scope="col" class="number">2024 年（元）</th><th scope="col" class="number">2023 年（元）</th></tr></thead><tbody><tr><th scope="row">' +
        escape(row.label) + '</th><td class="number">' + yuan(row.current) + '</td><td class="number">' + yuan(row.previous) +
        '</td></tr>' + (row === profit && state.practice && matches() < 8
          ? '<tr class="mismatch"><th scope="row">归母净利润</th><td class="number">' + yuan(report.parentProfit[0]) +
            '</td><td class="number">' + yuan(report.parentProfit[1]) + '</td></tr>' : '') + '</tbody></table></div>'
      : '<blockquote>' + escape(id === 'management' ? report.management : '年报披露期末应收账款余额、坏账准备、净额和四个账龄区间。') + '</blockquote>';
    const image = 'basis/p' + page + '.webp';
    const fix = row === profit && state.practice && matches() < 8
      ? '<p class="note-box">「净利润」包含少数股东损益。上表第二行只是归属于母公司股东的份额。</p>' +
        '<button class="cash-button accent" type="button" data-action="fix">按原文修正两项金额</button>'
      : '';
    document.querySelector('#source-page').textContent = '格力电器 2024 年报 · PDF 第 ' + page + ' 页';
    document.querySelector('#source-title').textContent = title;
    document.querySelector('#source-body').innerHTML = sourceQuote + fix +
      '<details><summary>展开原页截图</summary><a href="' + image + '" target="_blank" rel="noopener"><img loading="lazy" src="' +
      image + '" alt="格力电器 2024 年报第 ' + page + ' 页原文预览"></a></details>' +
      '<a class="source-link" href="' + report.reportURL + '#page=' + page + '" target="_blank" rel="noopener">打开披露原件第 ' + page + ' 页</a>';
    sourceDialog.showModal();
  }

  function download() {
    const year = state.period === 'current' ? report.year : report.previous;
    const result = reconciliation(state.period);
    const cite = page => '[PDF 第 ' + page + ' 页](' + report.reportURL + '#page=' + page + ')';
    const lines = [
      '# 格力电器 2024 年报现金流核对', '', '合并口径｜人民币元｜公开样例',
      '', '## 报表金额', '', '| 项目 | 2024 年 | 2023 年 | 原文 |', '| --- | ---: | ---: | --- |',
      ...report.metrics.map(metric => '| ' + metric.label + ' | ' + columns.map(column => yuan(state.amounts[metric.key][column])).join(' | ') +
        ' | ' + cite(metric.page) + ' |'),
      '', '## ' + year + ' 年现金流调节', '', '| 项目 | 金额（元） | 原文 |', '| --- | ---: | --- |',
      ...result.items.map(row => '| ' + row.label + ' | ' + yuan(row.value) + ' | ' + cite(row.page) + ' |'),
      '', '加总金额 ' + yuan(result.subtotal) + ' 元。与经营活动现金流量净额的差额为 ' + yuan(result.residual) + ' 元。',
      '', '## 查证记录', '', '- 合并口径与单位已核对。按原始金额以分为单位逐项相加。',
      '- 管理层原文为「' + report.management + '」 ' + cite(35),
      '- 应收账款净额上升。待查账龄和客户构成。 ' + cite(157)
    ];
    if (state.practice) lines.push('- 受控练习将归母净利润误填为合并净利润。按第 113 页修正后，匹配金额从 6/8 恢复为 8/8。');
    const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '格力电器-' + year + '-现金流核对.md';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    document.querySelector('#export-notice').textContent = '核对记录已生成。';
  }

  document.querySelector('#desk').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const { step, action, source, year } = button.dataset;
    if (step !== undefined) navigate(Number(step));
    if (source) showSource(source);
    if (year && year !== state.period) {
      const offset = body.querySelector('.chart-viewport').scrollLeft;
      state.period = year;
      body.innerHTML = markUpAnalysis();
      body.querySelector('.chart-viewport').scrollLeft = offset;
      body.querySelector('[data-year="' + year + '"]').focus({ preventScroll: true });
    }
    if (action === 'start' || action === 'practice') start(action === 'practice');
    if (action === 'confirm' && matches() === 8) {
      state.confirmed = true;
      navigate(2);
    }
    if (action === 'review') navigate(1);
    if (action === 'analysis') navigate(2);
    if (action === 'report') navigate(3);
    if (action === 'download') download();
    if (action === 'reset') {
      state.amounts = null;
      state.confirmed = false;
      navigate(0);
    }
  });
  sourceDialog.addEventListener('click', event => {
    if (!event.target.closest('[data-action="fix"]')) return;
    state.amounts[profit.key] = { current: profit.current, previous: profit.previous };
    state.confirmed = false;
    sourceDialog.close();
    render();
    body.querySelector('[data-action="confirm"]').focus({ preventScroll: true });
  });
  render();
})();
