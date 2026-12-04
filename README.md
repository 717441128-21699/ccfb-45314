# 铜鼓形态智能分型系统

从铜鼓**侧面手机照片**中自动提取绕中轴旋转体的鼓身剖面曲线，按考古类型学特征判别
**八大类型**（万家坝型、石寨山型、冷水冲型、北流型、灵山型、麻江型、西盟型、遵义型），
并与博物馆已知年代铜鼓的剖面曲线逐一比较，列出最像的几面。

四个页面（哈希路由，单页应用）：

1. **照片导入 `#/import`**：拖拽/选择手机照片（本地处理，不上传）；或选择类型/角度/遮挡，
   一键渲染**带真值的合成铜鼓照片**用于自检。
2. **轮廓提取 `#/contour`**：OpenCV.js 完成鼓身分割、中轴与滚转估计、鼓面椭圆扁度测仰角、
   纵向扶正、逐行左右轮廓扫描与对称稳健融合；可切换「扶正轮廓叠加 / 分割掩码 / 原图中轴」三视图，
   并显示逐步耗时日志。
3. **剖面曲线 `#/curve`**：SVG 半剖面图（鼓面→鼓足），标注胸最鼓、腰最细、胸腰交界（折/圆）、
   足外撇拟合段；给出胸径/面径比、面径/鼓高、腰/面、交界判定与置信度、足撇角等比例特征；
   合成样本可直接看到对真值的误差核对。
4. **分型检索 `#/search`**：剖面比较与类型判别在 **Web Worker** 中运行——八型原型评分 +
   320 面内置参考馆藏剖面逐一检索，输出类型把握度与 Top5 相似鼓（含年代、馆藏、曲线叠加迷你图）。

## 技术栈

- TypeScript + Vite（无前端框架，原生 DOM + SVG）
- OpenCV.js 4.10（`@techstark/opencv-js`，wasm 内联）：GrabCut 分割、形态学、连通组件、
  `fitLine` 中轴/滚转、`fitEllipse` 鼓面扁度、`warpAffine/resize` 扶正
- Web Worker（`src/worker/profile.worker.ts`）：`src/core/classify.ts` 的八型评分与馆藏检索
- Node 评测：`tsx` + `@napi-rs/canvas`（与浏览器共用同一套渲染器与 CV 管线代码）

## 目录结构

```
src/
  drum/
    profile.ts       # 剖面参数模型、PCHIP/折角建模、SG 微分、考古特征提取
    archetypes.ts    # 八大类型原型参数区间、随机采样
    rng.ts           # 确定性随机
    metrics.ts       # 提取曲线 vs 真值核对指标
  render/
    draw-scene.ts    # 合成照片渲染器（背景/材质/锈斑花纹/蛙耳绳架/人物柱遮挡/机位）
    cases.ts         # 评测用例集（训练 32 + 测试 144 + quick 8）
    render-browser.ts
  cv/
    cv-loader.ts     # OpenCV.js 加载（浏览器动态 chunk / Node createRequire + 注入）
    pipeline.ts      # 分割→中轴→椭圆→扶正→扫描→融合→特征 主管线
    robust-profile.ts# 双侧稳健 LOESS-IRLS 融合与单边遮挡补全
  core/
    classify.ts      # 八型模板评分 + 320 馆藏检索（Worker/评测共用）
    worker-client.ts
  worker/profile.worker.ts
  data/museum-catalog.json   # 320 面参考馆藏（脚本生成，可替换为真实数据库）
  app/                       # 状态、路由、四个页面、样式
scripts/
  gen-catalog.ts     # 重新生成馆藏库
  eval.ts            # 端到端指标评测（产出 eval-report.json 与 eval-out/ 叠加图）
```

## 运行

```bash
npm install
npm run dev        # 开发服务器 http://127.0.0.1:5180
npm run build      # tsc 类型检查 + Vite 构建
npm run preview    # 预览构建产物
npm run gen:catalog# 重新生成 src/data/museum-catalog.json
npm run eval       # 全量评测：分块跑训练 32 + 测试 144 例，聚合 + 折/圆阈值标定 → eval-report.json
npm run eval:quick # 8 例冒烟（JSONL 输出到 stdout）
node scripts/aggregate.mjs   # 仅聚合 eval-chunks/*.jsonl
```

浏览器端到端冒烟（需本机 Chrome/Edge；`puppeteer-core` 已在 devDependencies）：
先 `npm run dev`，再 `node scripts/smoke-browser.mjs`（默认连 127.0.0.1:5180，
可用 `SMOKE_URL` 或命令行参数覆盖；截图写入 `eval-out/smoke-*.png`）。

评测的分块产物在 `eval-chunks/`，每块是一行一个用例的 JSONL（含 MAE、比率误差、
足角误差、折/圆判定与 foldness、类型预测）；`scripts/aggregate.mjs` 汇总均值/分位/
分组分解并用 32 例训练集标定折/圆阈值，输出 `eval-report.json` 与 gates。

## 验证指标（任务要求）

评测自己渲染带真值的铜鼓侧面照片：8 个类型 × 3 种机位（正侧 / 轻斜仰角 9–17° /
明显斜拍仰角 21–29°，滚转 ±10°）× 3 种遮挡（无 / 人物 / 柱子）× 2 个种子 = 144 例，
折/圆标签在格内平衡；另有 32 例训练集用于折/圆阈值标定。每例走**与浏览器完全相同**的
`extractProfile` 管线，核对：

| 指标 | 要求 | 报告字段 |
|---|---|---|
| 剖面曲线平均偏差（对真值，归一化鼓高 H） | ≤ 1.5% H | `summary.maePctMean / maePctMax` |
| 胸腰交界 折/圆 判定正确率 | ≥ 90% | `summary.junctionAcc` |
| 胸径/面径之比相对误差 | ≤ 2% | `summary.ratioErrPctMean/Max` |
| 鼓足外撇角绝对误差 | ≤ 3° | `summary.footErrMax` |

结果写入 `eval-report.json`；`eval-out/` 保存原图与「扶正图 + 提取轮廓 + 真值虚线 +
特征点」叠加 PNG（全量模式保存最差 12 例与每型代表例）。

渲染器显式建模了干扰物：鼓面边沿立蛙（4–6 只，投影到椭圆周边）、鼓身两侧环耳、
吊绳与横木/架柱、锈斑铜绿与花纹带——它们不进入外轮廓掩码的主体，且在逐行稳健融合中
作为窄凸起/单侧异常被剔除；人物与柱子作为前景遮挡，利用左右对称先验由完好一侧补全。

## 关于馆藏库

`museum-catalog.json` 是按各类型考古形态区间、用同一剖面模型确定性生成的 320 面典型样本
（每型 40 面，含年代标签、馆藏名与 64 点剖面），用于打通「曲线比较 + 分型 + 检索」链路
并做可复现验证。接入真实博物馆数据时，只需保持记录结构
（`{id,name,museum,typeId,period,curve:number[64],features}`）替换该 JSON，
`classify.ts` 与 Worker 无需改动。
