## Fixed

- a11y（WCAG 2.5.8 AA 24×24 CSS px）：10 处可点击面不再被 `h-auto` / `p-0` / `py-0.5` / `size-3` / `min-w-0` 顶掉基元命中档：
  画布历史面板「重试」、素材库「重试」/「清空」、全局步骤日志「取消」/「清空」、资源库搜索「清空」、历史产物「下载」链（`min-h-6 min-w-6`）、队列筛选「清除」、成片「重新合成」（`size=xs`）、模式契约「必填开关」（`min-h-6 min-w-8`，视觉仍小、命中区撑开）、侧栏折叠页签「关闭」（不再 `size-3`/`p-0`，保留 12px 图标、24px 命中档）、模型测试 A/B「取消」（`size=icon-xs`，不再 `h-auto`/`py-0.5`）。
- `screen-audit` 新增 `primitive-override` 逐处探针（`size=xs` / `size=icon-*` + `h-auto`/`p-0` ⇒ 候选），用例钉住「`size=icon-*`/`xs` 不得出现 `h-auto`/`p-0`」；候选不是判决。
