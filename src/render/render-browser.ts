// 浏览器端合成样本渲染适配（DOM canvas）。
import { drawScene, type SceneSpec, type RenderInfo } from '../render/draw-scene';

export function renderDrumCanvas(spec: SceneSpec): { canvas: HTMLCanvasElement; info: RenderInfo } {
  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const info = drawScene(ctx, spec);
  return { canvas, info };
}

/** 把图片文件解码并限制最大边后转为 SourceImage 所需的 canvas/ImageData/dataURL */
export async function fileToSource(file: File, maxDim = 1600): Promise<{
  canvas: HTMLCanvasElement;
  imageData: ImageData;
  dataUrl: string;
  width: number;
  height: number;
}> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = url;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(2, Math.round(img.naturalWidth * scale));
    const h = Math.max(2, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    return { canvas, imageData, dataUrl: canvas.toDataURL('image/jpeg', 0.92), width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}
