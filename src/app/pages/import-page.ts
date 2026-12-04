import { app } from '../app';
import { h, clear } from '../dom';
import { DRUM_TYPES } from '../../drum/archetypes';
import type { AnglePreset, OccPreset } from '../../render/cases';

export function mountImport(root: HTMLElement): () => void {
  let errorMsg = '';
  const local = h('div');

  const fileInput = h('input', {
    type: 'file',
    accept: 'image/*',
    style: 'display:none',
    on: {
      change: async () => {
        const f = fileInput.files?.[0];
        if (!f) return;
        try {
          await app.loadFile(f);
        } catch (e) {
          errorMsg = '图片读取失败：' + (e instanceof Error ? e.message : String(e));
          render();
        }
      },
    },
  }) as HTMLInputElement;

  const typeSel = h(
    'select',
    { 'aria-label': '铜鼓类型' },
    h('option', { value: 'random' }, '随机类型'),
    ...DRUM_TYPES.map((t) => h('option', { value: t.id }, t.name + '（' + t.period + '）')),
  ) as HTMLSelectElement;
  const angleSel = h(
    'select',
    { 'aria-label': '拍摄角度' },
    h('option', { value: '0' }, '正侧面（仰角≈0°）'),
    h('option', { value: '1' }, '轻度斜拍（仰角 9–17°）'),
    h('option', { value: '2' }, '明显斜拍（仰角 21–29°，鼓面扁）'),
    h('option', { value: 'random' }, '随机角度'),
  ) as HTMLSelectElement;
  const occSel = h(
    'select',
    { 'aria-label': '遮挡情况' },
    h('option', { value: '0' }, '无遮挡'),
    h('option', { value: '1' }, '村民人物遮挡'),
    h('option', { value: '2' }, '柱子遮挡'),
    h('option', { value: 'random' }, '随机遮挡'),
  ) as HTMLSelectElement;

  const genBtn = h(
    'button',
    { class: 'btn btn-primary', type: 'button' },
    '🎲 生成带真值的合成铜鼓照片',
  ) as HTMLButtonElement;
  genBtn.addEventListener('click', async () => {
    genBtn.disabled = true;
    genBtn.textContent = '正在渲染…';
    try {
      const angleRaw = angleSel.value;
      const occRaw = occSel.value;
      const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
      await app.generateDemo({
        seed,
        typeId: typeSel.value === 'random' ? undefined : (typeSel.value as any),
        anglePreset: angleRaw === 'random' ? undefined : (Number(angleRaw) as AnglePreset),
        occPreset: occRaw === 'random' ? undefined : (Number(occRaw) as OccPreset),
        maxDim: 1400,
        targetK: 780,
      });
    } catch (e) {
      errorMsg = '合成渲染失败：' + (e instanceof Error ? e.message : String(e));
      render();
      genBtn.disabled = false;
      genBtn.textContent = '🎲 生成带真值的合成铜鼓照片';
    }
  });

  const dropzone = h(
    'div',
    {
      class: 'dropzone',
      role: 'button',
      tabindex: '0',
      'aria-label': '上传铜鼓侧面照片',
      on: {
        click: () => fileInput.click(),
        keydown: ((e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInput.click();
          }
        }) as EventListener,
        dragover: ((e: DragEvent) => {
          e.preventDefault();
          dropzone.classList.add('drag');
        }) as EventListener,
        dragleave: (() => dropzone.classList.remove('drag')) as EventListener,
        drop: ((e: DragEvent) => {
          e.preventDefault();
          dropzone.classList.remove('drag');
          const f = e.dataTransfer?.files?.[0];
          if (f) {
            app
              .loadFile(f)
              .catch((err) => {
                errorMsg = '图片读取失败：' + String(err);
                render();
              });
          }
        }) as EventListener,
      },
    },
    h('div', { class: 'dz-icon' }, '📷'),
    h('h3', {}, '点击选择或拖拽村民手机拍摄的铜鼓侧面照片'),
    h('p', {}, '支持 JPG / PNG；建议包含整面鼓、尽量正侧。照片仅在本机浏览器内处理，不会上传。'),
  );

  const sourceCard = h('div');

  function renderSourceCard() {
    clear(sourceCard);
    const s = app.state.source;
    if (!s) {
      sourceCard.append(
        h('div', { class: 'card' }, h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '当前未载入照片')),
      );
      return;
    }
    const badges = [
      h('span', { class: 'badge bronze' }, s.synthetic ? '合成真值样本' : '本地照片'),
      h('span', { class: 'badge' }, `${s.width} × ${s.height} px`),
    ];
    if (s.synthetic) {
      badges.push(h('span', { class: 'badge jade' }, `真值类型：${s.synthetic.spec.typeId}`));
      badges.push(h('span', { class: 'badge blue' }, `仰角 ${s.synthetic.spec.camera.elevDeg.toFixed(0)}° / 滚转 ${s.synthetic.spec.camera.rollDeg.toFixed(1)}°`));
      badges.push(h('span', { class: 'badge red' }, `遮挡：${s.synthetic.spec.occlusion.kind}`));
    }
    sourceCard.append(
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'thumb-card' },
          h('img', { class: 'thumb', src: s.dataUrl, alt: s.name }),
          h('div', { class: 'thumb-info' },
            h('div', { class: 'name' }, s.name),
            h('div', { class: 'meta' }, s.synthetic ? '由内置渲染器按考古剖面模型、材质、花纹、蛙饰/耳/绳/架与遮挡自动生成，附完整真值曲线。' : '已解码并限制最大边 1600px，用于 OpenCV.js 分割与轮廓提取。'),
            h('div', { class: 'flex', style: 'margin-bottom:12px' }, ...badges),
            h('div', { class: 'btn-row' },
              h('a', { class: 'btn btn-primary', href: '#/contour' }, '下一步：轮廓提取 →'),
              h('button', {
                class: 'btn btn-sm',
                type: 'button',
                on: {
                  click: () => {
                    app.set({ source: null, extraction: null, analysis: null });
                    render();
                  },
                },
              }, '移除照片'),
            ),
          ),
        ),
      ),
    );
  }

  function render() {
    clear(local);
    if (errorMsg) {
      local.append(h('div', { class: 'error-banner' }, errorMsg), );
    }
    local.append(
      h(
        'div',
        { class: 'page-head' },
        h('span', { class: 'eyebrow' }, 'STEP 1 · 照片导入'),
        h('h1', {}, '导入铜鼓侧面照片'),
        h('p', { class: 'desc' }, '县里普查登记的几百面民间铜鼓只有手机照片：有的正侧、有的斜拍，鼓挂在架上，前面可能有人或柱子。本系统先在本机完成鼓身分割与轮廓提取，再把剖面曲线送入分型与馆藏检索。'),
      ),
      h('div', { class: 'grid grid-2' },
        h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '① 上传照片'),
          dropzone,
          fileInput,
          h('div', { style: 'height:14px' }),
          h('div', { class: 'notice' }, '处理全程在浏览器内完成：OpenCV.js 负责分割、中轴与轮廓；剖面比较与分型在 Web Worker 中运行。'),
        ),
        h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('span', { class: 'dot' }), '② 没有照片？生成带真值的测试样本'),
          h('p', { class: 'card-sub' }, '按八大类型的考古形态参数渲染：含锈斑铜绿、花纹带、鼓面立蛙、两侧耳、吊绳横木，以及人物/柱子遮挡与斜拍机位；每例都带真实剖面曲线，可用于核验算法精度。'),
          h('div', { class: 'form-grid' },
            h('div', { class: 'field' }, h('label', {}, '铜鼓类型'), typeSel),
            h('div', { class: 'field' }, h('label', {}, '拍摄角度'), angleSel),
            h('div', { class: 'field' }, h('label', {}, '遮挡'), occSel),
          ),
          h('div', { class: 'btn-row mt-12' }, genBtn),
        ),
      ),
      h('div', { class: 'mt-18' }, sourceCard),
      h('div', { class: 'workflow-strip' },
        wf('1', '照片导入', '上传手机照片或生成真值合成样本'),
        wf('2', '轮廓提取', 'OpenCV.js 分割鼓身、找中轴、扶正并提取半径曲线'),
        wf('3', '剖面曲线', '量出胸/腰/折圆/足撇特征与比例'),
        wf('4', '分型检索', 'Worker 判别八型并与 320 面馆藏曲线比对'),
      ),
    );
    renderSourceCard();
  }

  function wf(num: string, title: string, desc: string) {
    return h('div', { class: 'wf-step' }, h('div', { class: 'wf-num' }, num), h('div', {}, h('h4', {}, title), h('p', {}, desc)));
  }

  render();
  const unsub = app.subscribe(() => renderSourceCard());
  root.append(local);
  return () => unsub();
}
