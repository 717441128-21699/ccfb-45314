// Web Worker 客户端：单例 Worker + 请求/响应配对。
import type { AnalysisOutput } from '../core/classify';
import type { DrumFeatures, ProfileCurve } from '../drum/profile';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (o: AnalysisOutput) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../worker/profile.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent) => {
    const msg = ev.data as { id: number; ok: boolean; output?: AnalysisOutput; error?: string };
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok && msg.output) p.resolve(msg.output);
    else p.reject(new Error(msg.error ?? 'Worker 分析失败'));
  };
  worker.onerror = (e) => {
    const err = new Error(e.message || 'Worker 运行错误');
    for (const [, p] of pending) p.reject(err);
    pending.clear();
  };
  return worker;
}

export function analyzeInWorker(curve: ProfileCurve, features: DrumFeatures): Promise<AnalysisOutput> {
  const w = getWorker();
  const id = ++seq;
  return new Promise<AnalysisOutput>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, curve, features });
  });
}
