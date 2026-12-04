// 全局应用状态（轻量发布订阅），四个页面共享来源图、提取结果与 Worker 分析结果。
import { extractProfile, type ExtractionResult } from '../cv/pipeline';
import { analyzeInWorker } from '../core/worker-client';
import type { AnalysisOutput } from '../core/classify';
import { fileToSource, renderDrumCanvas } from '../render/render-browser';
import { makeSceneSpec, type MakeCaseOptions } from '../render/cases';
import type { SceneSpec, RenderInfo } from '../render/draw-scene';

export interface SourceImage {
  name: string;
  width: number;
  height: number;
  imageData: ImageData;
  canvas: HTMLCanvasElement;
  dataUrl: string;
  synthetic?: { spec: SceneSpec; info: RenderInfo };
}

export interface AppState {
  source: SourceImage | null;
  extraction: ExtractionResult | null;
  extracting: boolean;
  extractionError: string | null;
  analysis: AnalysisOutput | null;
  analyzing: boolean;
  analysisError: string | null;
  logs: string[];
}

type Listener = () => void;

class AppController {
  state: AppState = {
    source: null,
    extraction: null,
    extracting: false,
    extractionError: null,
    analysis: null,
    analyzing: false,
    analysisError: null,
    logs: [],
  };

  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  log(msg: string): void {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    this.state = { ...this.state, logs: [...this.state.logs.slice(-240), `[${time}] ${msg}`] };
    this.emit();
  }

  resetPipeline(): void {
    this.state = {
      ...this.state,
      extraction: null,
      extracting: false,
      extractionError: null,
      analysis: null,
      analyzing: false,
      analysisError: null,
      logs: [],
    };
    this.emit();
  }

  async loadFile(file: File): Promise<void> {
    const decoded = await fileToSource(file);
    const source: SourceImage = {
      name: file.name || '手机照片',
      width: decoded.width,
      height: decoded.height,
      imageData: decoded.imageData,
      canvas: decoded.canvas,
      dataUrl: decoded.dataUrl,
    };
    this.set({ source, extraction: null, analysis: null, extractionError: null, analysisError: null, logs: [] });
    location.hash = '#/contour';
  }

  async generateDemo(opts: MakeCaseOptions): Promise<void> {
    const spec = makeSceneSpec(opts);
    const { canvas, info } = renderDrumCanvas(spec);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const imageData = ctx.getImageData(0, 0, spec.width, spec.height);
    const source: SourceImage = {
      name: `合成真值样本 · ${spec.typeId} · seed ${spec.seed}`,
      width: spec.width,
      height: spec.height,
      imageData,
      canvas,
      dataUrl: canvas.toDataURL('image/png'),
      synthetic: { spec, info },
    };
    this.set({ source, extraction: null, analysis: null, extractionError: null, analysisError: null, logs: [] });
    location.hash = '#/contour';
  }

  async runExtraction(): Promise<void> {
    const source = this.state.source;
    if (!source || this.state.extracting) return;
    this.set({ extracting: true, extractionError: null, logs: [] });
    try {
      const result = await extractProfile(source.imageData, {
        onLog: (m) => this.log(m),
        maxDim: 1600,
      });
      this.set({ extraction: result, extracting: false });
    } catch (err) {
      this.set({ extracting: false, extractionError: err instanceof Error ? err.stack || err.message : String(err) });
    }
  }

  async runAnalysis(): Promise<void> {
    const ex = this.state.extraction;
    if (!ex || this.state.analyzing) return;
    this.set({ analyzing: true, analysisError: null });
    try {
      const output = await analyzeInWorker(ex.curve, ex.features);
      this.set({ analysis: output, analyzing: false });
    } catch (err) {
      this.set({ analyzing: false, analysisError: err instanceof Error ? err.message : String(err) });
    }
  }
}

export const app = new AppController();
