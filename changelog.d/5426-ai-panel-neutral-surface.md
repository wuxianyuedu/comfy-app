## Fixed

- **工坊 AI 操作卡片的紫色背景改中性**（ISSUE #5405 后续 / #5426）：`ScriptGenerator` 的「生成剧本」卡与 `ExtractToolbar` 的「提取」卡此前整块用 `bg-primary-soft/30` + `border-primary-soft`（深色档是品牌紫浅底 `#251d40`），上一轮结构性表面 token 改中性时没覆盖到这类用法，整片仍呈紫色、用户反馈看不清。
  - 两处卡片底改走中性表面 token `bg-surface`、边框改 `border-border`，标题文字 / 图标 / 主按钮的品牌紫保持不变 —— 品牌紫只留在强调与选中态。
  - 新增 `src/components/workshop/ai-panel-surface.test.ts`（按源码读的守卫）：钉住这两张卡不再用 `bg-primary-soft` 当背景、且标题与按钮的品牌紫仍在，防回退。
