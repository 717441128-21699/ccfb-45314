import { app } from '../app';
import { h, clear, svg } from '../dom';
import { TYPE_BY_ID } from '../../drum/archetypes';
import type { AnalysisOutput, MatchResult } from '../../core/classify';

function sparkline(query: number[], rec: number[]) {
  const W = 150;
  const H = 52;
  const pad = 5;
  const all = [...query, ...rec];
  const mn = Math.min(...all);
  const mx = Math.max(...all);
  const X = (i: number, n: number) => pad + (i / (n - 1)) * (W - 2 * pad);
  const Y = (v: number) => H - pad - ((v - mn) / Math.max(1e-6, mx - mn)) * (H - 2 * pad);
  const path = (arr: number[]) => arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${X(i, arr.length).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  return svg(
    'svg',
    { viewBox: `0 0 ${W} ${H}`, class: 'match-spark', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    svg('path', { d: path(rec), fill: 'none', stroke: '#b0a488', 'stroke-width': 1.6 }),
    svg('path', { d: path(query), fill: 'none', stroke: '#8a6538', 'stroke-width': 2 }),
  );
}

function matchCard(m: MatchResult, rank: number, query64: number[]) {
  const t = TYPE_BY_ID[m.record.typeId];
  return h(
    'div',
    { class: 'match-card' },
    h('div', { class: 'match-rank' }, String(rank)),
    h('div', { class: 'match-main' },
      h('div', { class: 'match-name' }, m.record.name),
      h('div', { class: 'match-meta' }, `${m.record.museum} · ${m.record.id} · ${m.record.region}`),
      h('div', { class: 'match-tags' },
        h('span', { class: 'badge bronze' }, m.record.typeName),
        h('span', { class: 'badge jade' }, `年代：${m.record.period}（${m.record.periodRange}）`),
      ),
    ),
    h('div', { class: 'match-right' },
      h('div', { class: 'sim-value' }, (m.similarity * 100).toFixed(1) + '%'),
      h('div', { class: 'sim-track' }, h('div', { class: 'sim-fill', style: `width:${(m.similarity * 100).toFixed(1)}%` })),
      sparkline(query64, m.record.curve),
      h('div', { style: 'font-size:.72rem; color:var(--ink-faint); margin-top:2px' }, '棕=本次提取 灰=馆藏剖面'),
    ),
  );
  void t;
}

function resultView(out: AnalysisOutput) {
  const pt = out.predictedType;
  const def = TYPE_BY_ID[pt.typeId];
  const pct = pt.probability * 100;
  const ring = h('div', { class: 'type-ring', style: `--p:${pct.toFixed(1)}` },
    h('div', { class: 'ring-inner' },
      h('div', { class: 'ring-pct' }, pct.toFixed(0) + '%'),
      h('div', { class: 'ring-cap' }, '类型把握度'),
    ),
  );

  const scoreRows = out.typeScores.map((s, i) =>
    h('div', { class: 'score-row' + (i === 0 ? ' top' : '') },
      h('div', { class: 's-name' }, s.typeName),
      h('div', { class: 'score-track' }, h('div', { class: 'score-fill', style: `width:${(s.probability * 100).toFixed(1)}%` })),
      h('div', { class: 's-pct' }, (s.probability * 100).toFixed(1) + '%'),
    ),
  );

  return h(
    'div',
    {},
    h('div', { class: 'card' },
      h('div', { class: 'type-hero' },
        ring,
        h('div', { class: 'type-hero-info' },
          h('span', { class: 'eyebrow' }, '分型结果 · 八型最近邻'),
          h('h2', {}, pt.typeName),
          h('div', { class: 'type-tags' },
            h('span', { class: 'badge bronze' }, `典型年代：${pt.period}`),
            h('span', { class: 'badge' }, def.periodRange),
            h('span', { class: 'badge blue' }, def.region),
            h('span', { class: 'badge jade' }, `Top5 中 ${out.sameTypeInTop5} 面同型`),
          ),
          h('p', { class: 'type-desc' }, def.description),
          h('div', { class: 'flex mt-12' },
            h('a', { class: 'btn btn-primary', href: '#/curve' }, '← 返回剖面曲线'),
            h('a', { class: 'btn', href: '#/import' }, '换一张照片'),
          ),
        ),
      ),
    ),
    h('div', { class: 'grid grid-2 mt-18' },
      h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '八大类型判别得分（Web Worker 计算）'),
        h('p', { class: 'card-sub' }, '综合 64 点剖面曲线 RMSE（权重 0.62）与七项考古特征的加权距离（权重 0.38），经 softmax 归一为把握度。'),
        ...scoreRows,
      ),
      h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '与博物馆已知年代铜鼓最像的 5 面'),
        h('p', { class: 'card-sub' }, '320 面参考馆藏剖面逐一比较形状（曲线 + 特征），按综合距离排序；迷你图为本次曲线（棕）与该馆藏曲线（灰）。'),
        ...out.matches.map((m, i) => matchCard(m, i + 1, out.queryCurve64)),
      ),
    ),
    h('div', { class: 'notice mt-18' }, '说明：内置馆藏库为按八大类型考古形态区间生成的 320 面典型剖面样本（每型 40 面，附年代与馆藏元数据），用于打通检索链路与精度验证；实际部署时将 src/data/museum-catalog.json 替换为博物馆藏品剖面数据库即可，检索算法与页面无需改动。'),
  );
}

export function mountSearch(root: HTMLElement): () => void {
  const local = h('div');

  function render() {
    clear(local);
    const st = app.state;
    local.append(
      h('div', { class: 'page-head' },
        h('span', { class: 'eyebrow' }, 'STEP 4 · 分型检索'),
        h('h1', {}, '类型判别与馆藏比对检索'),
        h('p', { class: 'desc' }, '剖面曲线比较与类型判别在 Web Worker 中执行：先按八种类型的形态原型给出最可能类型与把握度，再与博物馆几百面已知年代铜鼓的剖面逐一比较，列出最像的几面。'),
      ),
    );

    if (!st.source || !st.extraction) {
      local.append(
        h('div', { class: 'empty-state' },
          h('div', { class: 'icon' }, '🏺'),
          h('h3', {}, '还没有可检索的剖面'),
          h('p', {}, '请先完成照片导入与轮廓提取。'),
          h('a', { class: 'btn btn-primary mt-12', href: '#/import' }, '去导入照片 →'),
        ),
      );
      root.append(local);
      return;
    }

    if (st.analysisError) {
      local.append(h('div', { class: 'error-banner' }, 'Worker 分析失败：' + st.analysisError));
    }
    if (st.analyzing || !st.analysis) {
      local.append(
        h('div', { class: 'card', style: 'text-align:center; padding:60px 20px' },
          h('div', { class: 'status-bar', style: 'justify-content:center; font-size:1.05rem' }, h('span', { class: 'spinner', style: 'width:24px;height:24px;border-width:3px' }), 'Web Worker 正在比对八型原型与 320 面馆藏剖面…'),
          h('p', { style: 'color:var(--ink-faint); margin-top:12px; font-size:.86rem' }, '计算在后台线程进行，页面仍可查看轮廓与曲线。'),
        ),
      );
      root.append(local);
      if (!st.analyzing && !st.analysis && !st.analysisError) {
        void app.runAnalysis();
      }
      return;
    }

    local.append(resultView(st.analysis));
    root.append(local);
  }

  render();
  const unsub = app.subscribe(() => render());
  root.append(local);
  return () => unsub();
}
