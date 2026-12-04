import { app } from '../app';
import { h, clear } from '../dom';
import type { ExtractionResult } from '../../cv/pipeline';

type ViewMode = 'overlay' | 'mask' | 'original';

function drawContourOverlay(ctx: CanvasRenderingContext2D, res: ExtractionResult) {
  const ov = res.overlay;
  const line = (pts: { x: number; y: number }[], color: string, width: number, dash: number[] = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.setLineDash([]);
  };
  // 中轴
  line(ov.axisPts, '#ffd23f', 2.5, [10, 7]);
  // 左右轮廓
  line(ov.rightPts, '#ff5d5d', 3.5);
  line(ov.leftPts, '#4dd2ff', 3.5);
  // 足段拟合线
  ctx.strokeStyle = '#00ff9d';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(ov.footLine[0].x, ov.footLine[0].y);
  ctx.lineTo(ov.footLine[1].x, ov.footLine[1].y);
  ctx.stroke();
  // 特征点
  const mark = (p: { x: number; y: number }, color: string, label: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.stroke();
    ctx.font = 'bold 24px "Microsoft YaHei", sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.strokeText(label, p.x + 12, p.y - 12);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, p.x + 12, p.y - 12);
  };
  mark(ov.chest, '#7CFC00', '胸最鼓');
  mark(ov.waist, '#ff9f1c', '腰最细');
  mark(ov.junction, '#ff4dd2', res.features.junction === 'fold' ? '折' : '圆');
}

export function mountContour(root: HTMLElement): () => void {
  let view: ViewMode = 'overlay';
  let drawnFor: ExtractionResult | null = null;
  let drawnView: ViewMode | null = null;

  const canvas = h('canvas', { class: 'stage-canvas', width: 800, height: 600 }) as HTMLCanvasElement;

  const statusBox = h('div');
  const logBox = h('div', { class: 'log-panel' });
  const diagBox = h('div');
  const actionBox = h('div', { class: 'btn-row mt-12' });
  const viewTabs = h('div', { class: 'view-tabs' });

  const tabs: { id: ViewMode; label: string }[] = [
    { id: 'overlay', label: '扶正 · 轮廓叠加' },
    { id: 'mask', label: '鼓身分割掩码' },
    { id: 'original', label: '原图 · 中轴' },
  ];
  for (const t of tabs) {
    const btn = h(
      'button',
      {
        class: 'view-tab' + (t.id === view ? ' active' : ''),
        type: 'button',
        dataset: { view: t.id },
        on: {
          click: () => {
            view = t.id;
            drawnView = null;
            for (const b of Array.from(viewTabs.children) as HTMLElement[]) {
              b.classList.toggle('active', b.dataset.view === view);
            }
            draw();
          },
        },
      },
      t.label,
    );
    viewTabs.append(btn);
  }

  const rerunBtn = h(
    'button',
    {
      class: 'btn btn-primary',
      type: 'button',
      on: {
        click: () => {
          drawnFor = null;
          app.runExtraction();
        },
      },
    },
    '↻ 重新提取',
  );

  function draw() {
    const st = app.state;
    const res = st.extraction;
    if (!res) {
      const ctx = canvas.getContext('2d')!;
      canvas.width = 800;
      canvas.height = 500;
      ctx.fillStyle = '#241d12';
      ctx.fillRect(0, 0, 800, 500);
      ctx.fillStyle = '#8a7c63';
      ctx.font = '20px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(st.extracting ? 'OpenCV.js 正在分割鼓身、估计中轴并提取轮廓…' : '暂无提取结果', 400, 250);
      ctx.textAlign = 'start';
      return;
    }
    if (drawnFor === res && drawnView === view) return;
    drawnFor = res;
    drawnView = view;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    if (view === 'original' && st.source) {
      canvas.width = st.source.width;
      canvas.height = st.source.height;
      ctx.drawImage(st.source.canvas, 0, 0);
      const ax = res.overlay.originalAxis;
      if (ax) {
        // originalAxis 位于管线处理分辨率坐标系，映射回源图尺寸
        const sx = st.source.width / res.width;
        const sy = st.source.height / res.height;
        ctx.strokeStyle = '#ffd23f';
        ctx.lineWidth = Math.max(3, st.source.width / 300);
        ctx.setLineDash([14, 9]);
        ctx.beginPath();
        ctx.moveTo(ax[0].x * sx, ax[0].y * sy);
        ctx.lineTo(ax[1].x * sx, ax[1].y * sy);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      return;
    }

    const img = view === 'mask' ? res.maskPreview : res.rectified;
    canvas.width = img.width;
    canvas.height = img.height;
    const imageData = new ImageData(new Uint8ClampedArray(img.data as any), img.width, img.height);
    ctx.putImageData(imageData, 0, 0);
    drawContourOverlay(ctx, res);
  }

  function renderStatus() {
    clear(statusBox);
    const st = app.state;
    if (st.extracting) {
      statusBox.append(
        h('div', { class: 'status-bar' }, h('span', { class: 'spinner' }), '正在用 OpenCV.js 提取轮廓（首次需加载约 10MB 运行时）…'),
      );
    } else if (st.extractionError) {
      statusBox.append(h('div', { class: 'error-banner' }, '提取失败：' + st.extractionError));
      statusBox.append(h('div', { class: 'btn-row' }, rerunBtn));
    } else if (st.extraction) {
      const f = st.extraction.features;
      const ov = st.extraction.overlay;
      statusBox.append(
        h('div', { class: 'flex' },
          h('span', { class: 'badge jade' }, '✓ 轮廓提取完成'),
          h('span', { class: 'badge bronze' }, `滚转校正 ${ov.rollDeg.toFixed(1)}°`),
          h('span', { class: 'badge blue' }, ov.ellipse ? `鼓面扁度 q=${ov.ellipse.q.toFixed(2)} → 仰角 ${ov.ellipse.elevDeg.toFixed(0)}°` : '正侧处理'),
          h('span', { class: 'badge' }, `扶正后鼓高 ${ov.Hpx} px`),
        ),
        h('div', { class: 'mt-12' },
          h('span', { class: 'badge' }, `胸/面径比 ${f.chestFaceRatio.toFixed(3)}`),
          ' ',
          h('span', { class: 'badge' }, `胸位 s=${f.chestS.toFixed(2)}`),
          ' ',
          h('span', { class: 'badge' }, `腰位 s=${f.waistS.toFixed(2)}`),
          ' ',
          h('span', { class: 'badge ' + (f.junction === 'fold' ? 'red' : 'jade') }, f.junction === 'fold' ? '胸腰交界：折' : '胸腰交界：圆'),
          ' ',
          h('span', { class: 'badge' }, `足外撇 ${f.footAngleDeg.toFixed(1)}°`),
        ),
      );
    } else {
      statusBox.append(h('div', { class: 'notice' }, '尚未开始提取。'));
    }
  }

  function renderLogs() {
    clear(logBox);
    const lines = app.state.logs;
    if (lines.length === 0) {
      logBox.textContent = app.state.extracting ? '初始化…' : '日志将显示在这里。';
      return;
    }
    logBox.textContent = lines.join('\n');
    logBox.scrollTop = logBox.scrollHeight;
  }

  function renderDiag() {
    clear(diagBox);
    const res = app.state.extraction;
    if (!res) return;
    const rows = res.logs.map(
      (l) => h('div', { class: 'flex', style: 'justify-content:space-between; padding:3px 0; border-bottom:1px dashed var(--line)' },
        h('span', { style: 'font-size:.82rem; color:var(--ink-soft)' }, l.step + (l.detail ? ` · ${l.detail}` : '')),
        h('span', { class: 'mono', style: 'font-size:.82rem; color:var(--bronze-deep); font-weight:700' }, l.ms + 'ms'),
      ),
    );
    diagBox.append(
      h('div', { class: 'card-title', style: 'margin-top:16px' }, h('span', { class: 'dot' }), '管线步骤与耗时'),
      ...rows,
    );
    actionBox.replaceChildren();
    actionBox.append(
      h('a', { class: 'btn btn-primary', href: '#/curve' }, '下一步：查看剖面曲线 →'),
      rerunBtn,
      h('a', { class: 'btn btn-ghost', href: '#/import' }, '← 换一张照片'),
    );
  }

  function renderAll() {
    renderStatus();
    renderLogs();
    renderDiag();
    draw();
  }

  const shell = h(
    'div',
    { class: 'page' },
    h('div', { class: 'page-head' },
      h('span', { class: 'eyebrow' }, 'STEP 2 · 轮廓提取'),
      h('h1', {}, '鼓身分割、中轴与轮廓提取'),
      h('p', { class: 'desc' }, 'OpenCV.js 完成 GrabCut 鼓身分割与连通组件选择；fitLine 估计滚转角并校正；由鼓面椭圆扁度估计拍摄仰角，沿中轴纵向扶正；逐行扫描左右轮廓，用对称互证与稳健融合得到半径曲线——耳、蛙、吊绳、横木等窄凸起被稳健回归剔除，一侧被人/柱挡住时由另一侧补全。'),
    ),
    app.state.source
      ? h('div', { class: 'grid grid-2' },
          h('div', { class: 'card' },
            h('div', { class: 'flex', style: 'justify-content:space-between; margin-bottom:10px' },
              h('div', { class: 'card-title', style: 'margin:0' }, h('span', { class: 'dot' }), '轮廓可视化'),
              viewTabs,
            ),
            h('div', { class: 'stage-wrap' }, canvas),
            h('div', { class: 'legend' },
              h('span', {}, h('i', { style: 'background:#ffd23f' }), '中轴'),
              h('span', {}, h('i', { style: 'background:#ff5d5d' }), '右侧轮廓'),
              h('span', {}, h('i', { style: 'background:#4dd2ff' }), '左侧轮廓'),
              h('span', {}, h('i', { style: 'background:#00ff9d' }), '足段拟合'),
              h('span', {}, h('i', { style: 'background:#7CFC00' }), '胸/腰/交界特征点'),
            ),
            h('div', { class: 'mt-12' }, statusBox),
            h('div', { class: 'mt-12' }, actionBox),
          ),
          h('div', {},
            h('div', { class: 'card' },
              h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '处理日志'),
              logBox,
            ),
            h('div', { class: 'card' }, diagBox),
          ),
        )
      : h('div', { class: 'empty-state' },
          h('div', { class: 'icon' }, '🫧'),
          h('h3', {}, '还没有载入照片'),
          h('p', {}, '请先到「照片导入」页上传手机照片，或生成一张带真值的合成铜鼓照片。'),
          h('a', { class: 'btn btn-primary mt-12', href: '#/import' }, '去导入照片 →'),
        ),
  );

  root.append(shell);
  renderAll();

  const unsub = app.subscribe(() => {
    renderStatus();
    renderLogs();
    renderDiag();
    draw();
  });

  // 进入页面且已有来源但尚未提取时自动开始
  if (app.state.source && !app.state.extraction && !app.state.extracting && !app.state.extractionError) {
    app.runExtraction();
  }

  return () => unsub();
}
