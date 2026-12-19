## Changed

- **拆文件第三十刀：`workshop/WorkshopStageBody.tsx` 832 → 五份**。
  - `workshop-stage-view-types.ts`（102 行）：**视图契约** —— 六段与剧本段共用的
    `WorkshopStageViewProps`、`STAGE_VIEW_KEYS` 与 `WorkshopStageViewDeps`。住叶子是因为
    视图件渲染剧本段，反过来会让剧本段 import 视图件成环。
  - `WorkshopStageChrome.tsx`（89 行）：**外壳件** —— 七段重件的懒加载注册表、
    `StageFallback` / `StageBoundary`、前置未就绪提示 `StagePrereqHint`。
  - `ScriptStage.tsx`（205 行）：剧本阶段那一段（空态 / 已有内容共用一副骨架）。
  - `WorkshopStageViews.tsx`（259 行）：六个互斥分支与全屏剧本编辑器的 JSX。
  - `WorkshopStageBody.tsx`（227 行）：入口 —— 取值、提示条、`StageFrame`，以及把视图件
    与契约原样再导出（导入面零改动）。

## Fixed

- **三条挂账归零**：`max-lines`、`react/function-component-definition` 6 处（六个组件全部
  改成 `const X = (…) => {…}` 形态）。`unicorn/filename-case` 的 1 处按既有裁决留在名单里，
  另外三份新文件名同批登记（`src/components/**` 的 `.tsx` 由 R1 要求 PascalCase，与本规则
  互斥 —— 裁决与 `ui/` 那一族相反，因为那里 R1 要求 kebab）。

## 顺带

- **四个源码档判据改成按族读**（新增 `tests/helpers/stage-body-family.ts` 清单）：拖拽导入、
  高度链、分块自愈、StageShell 外壳四条问的都是「六段都接上了吗」「容器类名有没有第二处」，
  问的不是它写在哪个文件里。判据语义一字未改，只是把「一份源码」换成「这一族」。
- `WorkshopStageShell.test.tsx` 的分支切片原来是按「文件里某个偏移」找下一个锚点（偏移量
  在单文件时代正好是常量）—— 改成从**本锚点之后**找 `{tab === "`，并在锚点上要求 `{` 前缀，
  免得撞上入口里按同一个值做的三元。
