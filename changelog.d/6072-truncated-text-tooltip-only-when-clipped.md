## Fixed

- **`TruncatedText` 没被截断时不再挂 Tooltip 基元**：#6072。此前无论是否截断都渲染
  `Tooltip.Root/Trigger`，只在没截断时把 label 置空、靠 `disabled` 关掉弹层 —— 弹层
  确实不弹，但基元本身照样挂载（`useState`/`useSyncExternalStore` 接线 + 三个冒泡阶段
  的原生监听器）。密集列表里这是可观的固定成本：特效库 144 行 × 每行 3 处 = 432 套，
  页面内 `[data-slot="tooltip-trigger"]` 实测 1213 个。
  修复后 `clipped === false` 时直接返回裸 `<span>`，tooltip trigger 降到 158 个。

  生产构建实测（标准 Chromium、无 Playwright 注入、从「队列」切过去 5 轮取中位、
  每轮读数前强制 `HeapProfiler.collectGarbage`）：

  | 页签             | 修复前 script | 修复后 script |
  | ---------------- | ------------- | ------------- |
  | 特效库（144 行） | 113~141ms     | 69~70ms       |
  | 风格库（60 行）  | 75~86ms       | 43ms          |
  | 脸库（108 行）   | 65~79ms       | 32ms          |
  | 服饰库（90 行）  | 66~70ms       | 34ms          |
  | 装饰库（72 行）  | 64ms          | 27ms          |

  行为不变：真被截断时仍出提示（`observeElementResize` 从「没截断」翻到「截断」
  时会重挂一次）；完整原文始终在 DOM 里。

- **结果卡用例改判真实分支**：#6072。`ResearchResultCard.test.tsx` 原先用
  `[data-slot="tooltip-trigger"]` 判断卡名走 `TruncatedText`，那等于要求「没截断也挂基元」。
  改成两侧各判一次：没截断时连基元都不在，桩出「被截断」时才挂上。量宽替身收进
  `tests/helpers/clipped-width.ts`（此前三份用例各抄一遍）。
