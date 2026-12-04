// OpenCV.js 运行时加载（@techstark/opencv-js 即官方 OpenCV.js 4.10 的 npm 打包，wasm 内联）。
// 浏览器中由 Vite 拆为独立 chunk，仅在进入轮廓提取时加载；
// Node/tsx 评测走 createRequire 的 CJS 路径（该 Emscripten 包在 tsx 的 ESM 动态导入下会异常空转）。

/* eslint-disable @typescript-eslint/no-explicit-any */
let cvPromise: Promise<any> | null = null;

function rawTrace(msg: string): void {
  const p = (globalThis as any).process;
  if (p?.versions?.node && typeof p._rawDebug === 'function') p._rawDebug(`[cvload ${Date.now() % 100000}] ${msg}`);
}

function cvReady(cv: any): Promise<any> {
  return new Promise((resolve, reject) => {
    rawTrace('cvReady enter Mat=' + typeof cv?.Mat + ' then=' + typeof cv?.then);
    if (cv && typeof cv.Mat === 'function') {
      rawTrace('cvReady immediate resolve');
      return resolve(cv);
    }
    if (cv && typeof cv.then === 'function') {
      cv.then(() => {
        rawTrace('cvReady then-callback Mat=' + typeof cv.Mat);
        resolve(cv);
      });
      setTimeout(() => {
        rawTrace('cvReady TIMEOUT reject');
        if (typeof cv.Mat === 'function') resolve(cv);
        else reject(new Error('OpenCV.js 初始化超时：cv.Mat 不可用'));
      }, 15000);
    } else {
      reject(new Error('无法识别的 OpenCV 模块对象'));
    }
  });
}

export function loadCv(): Promise<any> {
  rawTrace('loadCv called cached=' + (cvPromise !== null));
  if (cvPromise) return cvPromise;
  cvPromise = (async () => {
    const hasNode =
      typeof (globalThis as any).process !== 'undefined' &&
      !!(globalThis as any).process?.versions?.node;
    rawTrace('loadCv branch hasNode=' + hasNode);
    if (hasNode) {
      const { createRequire } = await import('node:module');
      const require = createRequire(import.meta.url);
      const cv = require('@techstark/opencv-js');
      rawTrace('loadCv require returned Mat=' + typeof cv.Mat);
      return cvReady(cv);
    }
    // 浏览器：Vite 处理 CJS 互操作与 chunk 拆分
    const mod: any = await import('@techstark/opencv-js');
    const cv: any = mod?.default ?? mod;
    return cvReady(cv);
  })();
  return cvPromise;
}

/**
 * 允许 Node/tsx 评测入口用自身的 createRequire 路径预加载 OpenCV 并注入，
 * 绕开 tsx 下库模块内动态导入的兼容问题；浏览器应用不调用此函数。
 */
export function setCvRuntime(cv: any): void {
  rawTrace('setCvRuntime called Mat=' + typeof cv?.Mat);
  cvPromise = cvReady(cv);
}

/** 把 ImageData / 类 ImageData 对象转成 CV_8UC4 Mat（调用方负责 delete） */
export function imageToMat(cv: any, image: { data: Uint8ClampedArray | Uint8Array; width: number; height: number }): any {
  const { width, height } = image;
  const mat = new cv.Mat(height, width, cv.CV_8UC4);
  mat.data.set(image.data as any);
  return mat;
}
