// 一键全量评测：分块运行 scripts/batch.ts（每块独立 tsx 进程，稳定快速），
// 输出 eval-chunks/*.jsonl，最后运行 scripts/aggregate.mjs 汇总并校准折/圆阈值。
// 用法：node scripts/run-eval.mjs
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

mkdirSync('eval-chunks', { recursive: true });

const chunks = [
  ['train', 0, 16],
  ['train', 16, 16],
  ...[0, 24, 48, 72, 96, 120].map((s) => ['test', s, 24]),
];

for (const [set, start, count] of chunks) {
  const out = `eval-chunks/${set}-${start}.jsonl`;
  const err = `eval-chunks/${set}-${start}.err`;
  const cmd = `npx tsx scripts/batch.ts --set ${set} --start ${start} --count ${count} > "${out}" 2> "${err}"`;
  console.log(`\n[run-eval] ${set} start=${start} count=${count} ...`);
  const r = spawnSync(cmd, { shell: true, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`[run-eval] chunk failed: ${set}@${start} status=${r.status}; see ${err}`);
    process.exit(1);
  }
}

console.log('\n[run-eval] aggregating ...');
const agg = spawnSync('node scripts/aggregate.mjs', { shell: true, stdio: 'inherit' });
process.exit(agg.status ?? 0);
