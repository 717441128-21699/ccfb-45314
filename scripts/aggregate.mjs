// 聚合 eval-chunks/*.jsonl → eval-report.json + 控制台摘要 + gates
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const dir = 'eval-chunks';
const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
const rows = [];
for (const f of files) {
  for (const line of readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
    const t = line.trim();
    if (t) rows.push(JSON.parse(t));
  }
}
const train = rows.filter((r) => r.set === 'train' && !r.error);
const test = rows.filter((r) => r.set === 'test' && !r.error);
const errors = rows.filter((r) => r.error);

const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

function junctionAccAt(data, thr) {
  let ok = 0;
  for (const r of data) {
    const pred = r.foldness >= thr ? 'fold' : 'round';
    if (pred === r.junctionTrue) ok++;
  }
  return ok / data.length;
}
// 训练集标定
let best = { thr: 6, acc: -1 };
for (let t = 1; t <= 30; t += 0.25) {
  const acc = junctionAccAt(train, t);
  if (acc > best.acc) best = { thr: Number(t.toFixed(2)), acc };
}

const summary = {
  nTest: test.length,
  nTrain: train.length,
  errors: errors.map((e) => ({ id: e.id, error: String(e.error).slice(0, 200) })),
  maePctMean: Number(mean(test.map((r) => r.maePct)).toFixed(3)),
  maePctMedian: Number(pct(test.map((r) => r.maePct), 0.5).toFixed(3)),
  maePctP95: Number(pct(test.map((r) => r.maePct), 0.95).toFixed(3)),
  maePctMax: Number(Math.max(...test.map((r) => r.maePct)).toFixed(3)),
  maeAllLe1_5: test.every((r) => r.maePct <= 1.5),
  maeMeanLe1_5: mean(test.map((r) => r.maePct)) <= 1.5,
  junctionAccBaked6: Number((test.filter((r) => r.junctionOk).length / test.length).toFixed(4)),
  junctionCalibratedThreshold: best.thr,
  trainJunctionAccAtCal: Number(best.acc.toFixed(4)),
  junctionAccCalibratedTest: Number(junctionAccAt(test, best.thr).toFixed(4)),
  ratioErrPctMean: Number(mean(test.map((r) => r.ratioErrPct)).toFixed(3)),
  ratioErrPctP95: Number(pct(test.map((r) => r.ratioErrPct), 0.95).toFixed(3)),
  ratioErrPctMax: Number(Math.max(...test.map((r) => r.ratioErrPct)).toFixed(3)),
  ratioAllLe2: test.every((r) => r.ratioErrPct <= 2),
  footErrMean: Number(mean(test.map((r) => r.footErr)).toFixed(2)),
  footErrP95: Number(pct(test.map((r) => r.footErr), 0.95).toFixed(2)),
  footErrMax: Number(Math.max(...test.map((r) => r.footErr)).toFixed(2)),
  footAllLe3: test.every((r) => r.footErr <= 3),
  typeAcc: Number((test.filter((r) => r.typeOk).length / test.length).toFixed(4)),
  avgMs: Math.round(mean(test.map((r) => r.ms))),
};

function group(keyFn) {
  const g = {};
  for (const r of test) {
    const k = keyFn(r);
    (g[k] ??= []).push(r);
  }
  return Object.fromEntries(Object.entries(g).map(([k, rs]) => ({
    [k]: {
      n: rs.length,
      maeMean: Number(mean(rs.map((r) => r.maePct)).toFixed(2)),
      maeMax: Number(Math.max(...rs.map((r) => r.maePct)).toFixed(2)),
      jaccBaked: Number((rs.filter((r) => r.junctionOk).length / rs.length).toFixed(2)),
      jaccCal: Number((rs.filter((r) => (r.foldness >= best.thr ? 'fold' : 'round') === r.junctionTrue).length / rs.length).toFixed(2)),
      ratioMean: Number(mean(rs.map((r) => r.ratioErrPct)).toFixed(2)),
      footMax: Number(Math.max(...rs.map((r) => r.footErr)).toFixed(1)),
      typeAcc: Number((rs.filter((r) => r.typeOk).length / rs.length).toFixed(2)),
    },
  })));
}
const breakdown = {
  byType: group((r) => r.typeId),
  byElev: group((r) => r.elev < 5 ? '0-3deg(正侧)' : r.elev < 20 ? '9-17deg(轻斜)' : '21-29deg(大斜)'),
  byOcc: group((r) => r.occ === 'none' ? 'none' : r.occ),
  byBg: group((r) => r.bg),
};

const gates = {
  curveMaeMeanLe1_5pct: summary.maeMeanLe1_5,
  curveMaeAllLe1_5pct: summary.maeAllLe1_5,
  junctionAccGe90Baked: summary.junctionAccBaked6 >= 0.9,
  junctionAccGe90Calibrated: summary.junctionAccCalibratedTest >= 0.9,
  ratioErrMeanLe2pct: summary.ratioErrPctMean <= 2,
  ratioErrAllLe2pct: summary.ratioAllLe2,
  footErrAllLe3deg: summary.footAllLe3,
};

const report = { generatedAt: new Date().toISOString(), bakedJunctionThreshold: 6, calibrated: best, summary, gates, breakdown, testRows: test, trainRows: train };
writeFileSync('eval-report.json', JSON.stringify(report, null, 2));

console.log(JSON.stringify(summary, null, 2));
console.log('\nGATES:', JSON.stringify(gates, null, 2));
console.log('\nBY ELEV:', JSON.stringify(breakdown.byElev, null, 1));
console.log('BY OCC:', JSON.stringify(breakdown.byOcc, null, 1));
console.log('BY TYPE:', JSON.stringify(breakdown.byType, null, 1));
console.log('BY BG:', JSON.stringify(breakdown.byBg, null, 1));
const pass = Object.values(gates).every(Boolean);
console.log(pass ? '\n✅ ALL GATES PASS' : '\n❌ SOME GATES FAIL');
process.exit(pass ? 0 : 1);
