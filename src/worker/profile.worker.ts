/// <reference lib="webworker" />
// 剖面曲线比较与类型判别 Worker：重型计算（八型模板 + 320 面馆藏逐一比较）
// 全部放在后台线程，避免阻塞轮廓页/曲线页交互。

import { analyzeProfile, type AnalysisOutput } from '../core/classify';
import type { DrumFeatures, ProfileCurve } from '../drum/profile';

export interface WorkerRequest {
  id: number;
  curve: ProfileCurve;
  features: DrumFeatures;
}

export interface WorkerResponse {
  id: number;
  ok: boolean;
  output?: AnalysisOutput;
  error?: string;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const { id, curve, features } = ev.data;
  try {
    const output = analyzeProfile(curve, features);
    const resp: WorkerResponse = { id, ok: true, output };
    ctx.postMessage(resp);
  } catch (err) {
    const resp: WorkerResponse = { id, ok: false, error: err instanceof Error ? err.stack || err.message : String(err) };
    ctx.postMessage(resp);
  }
};
