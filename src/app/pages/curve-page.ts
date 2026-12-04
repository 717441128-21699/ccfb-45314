import { app } from '../app';
import { h, clear, svg } from '../dom';
import { checkAgainstTruth } from '../../drum/metrics';
import type { ExtractionResult } from '../../cv/pipeline';

const VB_W = 760;
const VB_H = 660;
const PAD_L = 96;
const PAD_R = 46;
const PAD_T = 34;
const PAD_B = 56;
const PLOT_H = VB_H - PAD_T - PAD_B;

function buildChart(res: ExtractionResult, truthCheck: ReturnType<typeof checkAgainstTruth> | null) {
  const curve = res.curve;
  const f = res.features;
  const source = app.state.source;
  const truth = source?.synthetic?.info.truthCurve ?? null;

  const rhoMax = Math.max(
    ...curve.rho,
    truth ? Math.max(...truth.rho) : 0,
    f.chestRho,
  ) * 1.12;
  const axisX = PAD_L + 10;
  const sx = (VB_W - axisX - PAD_R) / rhoMax;
  const yAt = (s: number) => PAD_T + s * PLOT_H;
  const xAt = (rho: number) => axisX + rho * sx;

  const pathD = (rhos: number[], sArr: number[], sign: 1 | -1 = 1) =>
    rhos.map((r, i) => `${i === 0 ? 'M' : 'L'}${(axisX + sign * r * sx).toFixed(1)},${yAt(sArr[i]).toFixed(1)}`).join(' ');

  const grid: SVGElement[] = [];
  const sTicks = [0, 0.25, 0.5, 0.75, 1];
  const tickLabels: Record<number, string> = { 0: '鼓面 s=0', 0.25: '0.25', 0.5: '0.5', 0.75: '0.75', 1: '鼓足 s=1' };
  for (const s of sTicks) {
    const y = yAt(s);
    grid.push(svg('line', { x1: PAD_L, y1: y, x2: VB_W - PAD_R, y2: y, stroke: '#e0d5bd', 'stroke-width': 1, 'stroke-dasharray': s === 0 || s === 1 ? '0' : '4 5' }));
    grid.push(svg('text', { x: PAD_L - 10, y: y + 4, 'text-anchor': 'end', 'font-size': 13, fill: '#8a7c63' }, tickLabels[s]));
  }
  // 半径刻度（顶部/底部x轴）
  for (let r = 0.2; r <= rhoMax; r += 0.2) {
    const x = xAt(r);
    grid.push(svg('line', { x1: x, y1: PAD_T, x2: x, y2: PAD_T + 6, stroke: '#c3b493', 'stroke-width': 1 }));
    grid.push(svg('text', { x, y: PAD_T - 10, 'text-anchor': 'middle', 'font-size': 12, fill: '#8a7c63' }, r.toFixed(1)));
  }

  const children: SVGElement[] = [
    ...grid,
    // 中轴
    svg('line', { x1: axisX, y1: PAD_T - 6, x2: axisX, y2: PAD_T + PLOT_H + 6, stroke: '#5d4222', 'stroke-width': 2.5 }),
    svg('text', { x: axisX - 8, y: PAD_T - 14, 'text-anchor': 'end', 'font-size': 13, 'font-weight': 700, fill: '#5d4222' }, '中轴'),
    // 对称左轮廓（淡）
    svg('path', { d: pathD(curve.rho, curve.s, -1), fill: 'none', stroke: '#9db8c9', 'stroke-width': 2, 'stroke-dasharray': '6 5', opacity: 0.8 }),
    // 真值曲线
    ...(truth
      ? [svg('path', { d: pathD(truth.rho, truth.s, 1), fill: 'none', stroke: '#8a7c63', 'stroke-width': 2.5, 'stroke-dasharray': '8 6' })]
      : []),
    // 提取曲线填充 + 主线
    svg('path', {
      d: `${pathD(curve.rho, curve.s, 1)} L${axisX},${yAt(1)} L${axisX},${yAt(0)} Z`,
      fill: 'rgba(138,101,56,0.10)',
      stroke: 'none',
    }),
    svg('path', { d: pathD(curve.rho, curve.s, 1), fill: 'none', stroke: '#8a6538', 'stroke-width': 3.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
  ];

  // 足段拟合线
  const fsRho = curve.rho[Math.min(curve.rho.length - 1, Math.round(f.footStartS * (curve.rho.length - 1)))];
  children.push(
    svg('line', {
      x1: xAt(fsRho), y1: yAt(f.footStartS),
      x2: xAt(curve.rho[curve.rho.length - 1]), y2: yAt(1),
      stroke: '#2f8f63', 'stroke-width': 5, 'stroke-linecap': 'round',
    }),
  );

  // 特征点
  const marker = (s: number, rho: number, color: string, label: string, dx = 14, dy = -12) => {
    children.push(svg('circle', { cx: xAt(rho), cy: yAt(s), r: 8, fill: color, stroke: '#fff', 'stroke-width': 2.5 }));
    children.push(svg('text', { x: xAt(rho) + dx, y: yAt(s) + dy, 'font-size': 15, 'font-weight': 800, fill: color, stroke: '#fbf8f1', 'stroke-width': 3, paintOrder: 'stroke' }, label));
  };
  marker(f.chestS, f.chestRho, '#3f9e2f', `胸最鼓 ${(f.chestS * 100).toFixed(0)}%`);
  marker(f.waistS, f.waistRho, '#d97b12', `腰最细 ${(f.waistS * 100).toFixed(0)}%`, 14, 22);
  const jRho = curve.rho[Math.min(curve.rho.length - 1, Math.round(f.junctionS * (curve.s.length - 1)))];
  marker(f.junctionS, jRho, '#c2279b', f.junction === 'fold' ? '胸腰折棱' : '圆滑过渡', 14, -16);

  // 轴标题
  children.push(svg('text', { x: VB_W - PAD_R, y: VB_H - 18, 'text-anchor': 'end', 'font-size': 13, fill: '#5c503c' }, '半径 r / 鼓高 H →（与尺寸无关的比例）'));

  const chart = svg('svg', { viewBox: `0 0 ${VB_W} ${VB_H}`, class: 'chart-svg', role: 'img', 'aria-label': '铜鼓鼓身剖面曲线' }, ...children);

  const legend = h('div', { class: 'chart-legend' },
    h('span', {}, h('i', { class: 'sw', style: 'background:#8a6538' }), '提取剖面（右母线）'),
    h('span', {}, h('i', { class: 'sw', style: 'background:#9db8c9' }), '对称左母线（互证）'),
    h('span', {}, h('i', { class: 'sw', style: 'background:#2f8f63' }), '足外撇拟合段'),
    ...(truthCheck ? [h('span', {}, h('i', { class: 'sw', style: 'background:#8a7c63; background-image:linear-gradient(90deg,#8a7c63 60%,transparent 60%); background-size:8px 4px' }), '渲染真值曲线')] : []),
  );
  return h('div', { class: 'card chart-card' }, h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '鼓身剖面曲线（沿中轴 鼓面 → 鼓足）'), chart, legend);
}

function kpi(label: string, value: string, sub: string, tone: '' | 'good' | 'warn' = '') {
  return h('div', { class: 'kpi ' + tone }, h('div', { class: 'k-label' }, label), h('div', { class: 'k-value' }, value), h('div', { class: 'k-sub' }, sub));
}

export function mountCurve(root: HTMLElement): () => void {
  const local = h('div');

  function render() {
    clear(local);
    const st = app.state;
    const res: ExtractionResult | null = st.extraction;

    if (!st.source || !res) {
      local.append(
        h('div', { class: 'page-head' },
          h('span', { class: 'eyebrow' }, 'STEP 3 · 剖面曲线'),
          h('h1', {}, '鼓身剖面曲线与考古特征'),
        ),
        h('div', { class: 'empty-state' },
          h('div', { class: 'icon' }, '📈'),
          h('h3', {}, '还没有剖面曲线'),
          h('p', {}, '请先在「轮廓提取」页完成轮廓提取。'),
          h('a', { class: 'btn btn-primary mt-12', href: '#/contour' }, '去轮廓提取 →'),
        ),
      );
      root.append(local);
      return;
    }

    const f = res.features;
    const tc = st.source.synthetic ? checkAgainstTruth(f, st.source.synthetic.spec.params, st.source.synthetic.info.truthCurve, res.curve) : null;

    local.append(
      h('div', { class: 'page-head' },
        h('span', { class: 'eyebrow' }, 'STEP 3 · 剖面曲线'),
        h('h1', {}, '鼓身剖面曲线与分型特征'),
        h('p', { class: 'desc' }, '沿扶正后的中轴从鼓面到鼓足逐段量取半径，得到与尺寸无关的比例剖面；按考古定义定位胸最鼓、腰最细、胸腰交界折/圆与足外撇角。'),
      ),
      ...(tc ? [h('div', { class: 'card truth-panel mb-0' },
        h('div', { class: 'card-title' }, h('span', { class: 'dot', style: 'background:var(--jade)' }), '合成样本真值核对（本图由渲染器自带真值）'),
        h('div', { class: 'truth-grid' },
          truthItem('曲线平均偏差', `${tc.maePct.toFixed(2)}% H`, tc.maePct <= 1.5, '阈值 ≤ 1.5%'),
          truthItem('胸/面径比误差', `${tc.ratioRelErrPct.toFixed(2)}%`, tc.ratioRelErrPct <= 2, `真值 ${tc.ratioTrue.toFixed(3)} / 提取 ${tc.ratioPred.toFixed(3)}`),
          truthItem('足外撇角误差', `${tc.footAbsErrDeg.toFixed(2)}°`, tc.footAbsErrDeg <= 3, `真值 ${tc.footTrue.toFixed(1)}° / 提取 ${tc.footPred.toFixed(1)}°`),
          truthItem('折/圆判定', tc.junctionOk ? '正确 ✓' : `错误 ✗`, tc.junctionOk, `真值 ${tc.junctionTrue === 'fold' ? '折' : '圆'} / 判定 ${tc.junctionPred === 'fold' ? '折' : '圆'}`),
        ),
      )] : []),
      h('div', { class: 'kpi-grid mt-18' },
        kpi('胸径 / 面径', f.chestFaceRatio.toFixed(3), `胸位 s=${f.chestS.toFixed(2)}（距鼓面 ${(f.chestS * 100).toFixed(0)}% 鼓高）`, tc && tc.ratioRelErrPct <= 2 ? 'good' : ''),
        kpi('面径 / 鼓高', (2 * f.faceRho).toFixed(2), `面半径 r/H=${f.faceRho.toFixed(3)}`),
        kpi('腰径 / 面径', f.waistFaceRatio.toFixed(3), `腰位 s=${f.waistS.toFixed(2)}（最细处）`),
        kpi('胸腰交界', f.junction === 'fold' ? '一道折' : '圆滑过渡', `折锐度 ${f.foldness.toFixed(1)} · 置信 ${(f.junctionConfidence * 100).toFixed(0)}%`, f.junction === 'fold' ? 'warn' : 'good'),
        kpi('鼓足外撇角', `${f.footAngleDeg.toFixed(1)}°`, `足段起点 s=${f.footStartS.toFixed(2)} · 线性 R²=${f.footFitR2.toFixed(4)}`),
        kpi('曲线采样', `${res.curve.s.length} 点`, `扶正鼓高 ${res.overlay.Hpx} px · 侧权 L/R ${res.overlay.meanWeightL.toFixed(2)}/${res.overlay.meanWeightR.toFixed(2)}`),
      ),
      h('div', { class: 'grid grid-2 mt-18' },
        buildChart(res, tc),
        h('div', {},
          h('div', { class: 'card' },
            h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '特征的考古含义'),
            h('p', { style: 'font-size:.9rem; color:var(--ink-soft)' }, '八大类型的区分主要看侧面轮廓：鼓面宽窄（面径/鼓高）、胸部鼓出程度与位置（胸径/面径、胸位）、腰部收细程度（腰/面）、胸腰之间是折棱还是圆滑过渡（二阶曲率集中程度）、以及足的外撇角度。以上数值全部归一化为与鼓的实际尺寸无关的比例。'),
            h('div', { class: 'notice' }, '锈斑、花纹是鼓身内部纹理，分割基于外轮廓掩码，不会带入曲线；鼓面立蛙、两侧耳、吊绳与横木属于附加物，已在逐行稳健融合中作为窄凸起/单侧异常剔除。'),
          ),
          h('div', { class: 'card mt-18' },
            h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '下一步'),
            h('p', { style: 'font-size:.9rem; color:var(--ink-soft)' }, '剖面曲线与特征将送入 Web Worker：与八大类型原型做形状+特征加权评分，并与博物馆 320 面已知年代铜鼓的剖面逐一比较，列出最像的几面。'),
            st.analyzing
              ? h('div', { class: 'status-bar' }, h('span', { class: 'spinner' }), 'Worker 正在分型与检索…')
              : h('div', { class: 'btn-row' },
                  h('button', {
                    class: 'btn btn-primary',
                    type: 'button',
                    on: {
                      click: async () => {
                        await app.runAnalysis();
                        if (app.state.analysis) location.hash = '#/search';
                      },
                    },
                  }, '开始分型与馆藏检索 →'),
                  st.analysis ? h('a', { class: 'btn btn-jade', href: '#/search' }, '查看已有结果 →') : null,
                ),
            st.analysisError ? h('div', { class: 'error-banner mt-12' }, 'Worker 分析失败：' + st.analysisError) : null,
          ),
        ),
      ),
    );
  }

  function truthItem(label: string, value: string, ok: boolean, sub: string) {
    return h('div', { class: 'truth-item' },
      h('div', { class: 't-label' }, label),
      h('div', { class: 't-val ' + (ok ? 'pass' : 'fail') }, value),
      h('div', { style: 'font-size:.76rem; color:var(--ink-faint)' }, sub),
    );
  }

  render();
  const unsub = app.subscribe(() => render());
  root.append(local);
  return () => unsub();
}
