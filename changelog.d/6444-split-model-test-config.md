## Changed

- **拆文件第三十二刀：`workshop/model-test-config.ts` 776 → 三份 + 入口**。
  - `model-test-config-contract.ts`（224 行）：**契约与常量** —— 可测用途、会话键、标签表、
    统一输入的取值形状与 chat 参数、两条通道的承接集合、控件形态映射、尺寸复合口集合。
  - `model-test-config-candidates.ts`（303 行）：**候选与输入行** —— 契约行 / 兜底行的装配、
    候选形状与 id 编解码、未封装工作流、候选标签、按模式的候选筛选、数值与种子的解析。
  - `model-test-config-request.ts`（290 行）：**请求组装与视图派生** —— 生图 / 生成视频两条
    装配、模式页签与默认模式、进行中会话汇总、尺寸默认值、提交预览体与调试行。
  - `model-test-config.ts`（11 行）：入口，三份原样再导出（导入面零改动）。

## Fixed

- **两条挂账归零**：`max-lines` 1 份、`typescript/no-unnecessary-condition` 3 处。
  - `entry.types[0]` 在 `noUncheckedIndexedAccess` 关着时被读成「一定有值」，于是两处
    `type !== undefined` 被判恒真 —— 换 `.at(0)`：该类型确实是 `T | undefined`，而
    「零类型口」是真的会出现的形态（带序号参考图第 2 张起 / 自定义口），守卫必须留着。
  - `carried && type !== undefined ? type : null` 里的重复判断去掉（`carried` 已含它，
    TS 的别名条件收窄认这一层）。
  - `workflowPreviewBody` 的 `value?.trim() ?? ""` 收成 `value.trim()`。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
