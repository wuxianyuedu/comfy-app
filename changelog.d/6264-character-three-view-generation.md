## Added

- **角色三视图生成链路**（ISSUE #6264）：`threeView`（三视图）此前只是角色圣经的必备锚点声明（缺了算「没量到」，只能手动上传），没有生成入口。现在补一条从定妆照派生正/侧/背角度锚点的生成链路，并回流进镜头生图参考：
  - `Character` 新增 `threeViewUrl` 字段（随草稿 JSON 列持久化，无需迁移；口径同 `portraitUrl` / `performanceUrl`）。
  - 纯函数（`src/lib/workshop/acting-reference.ts`）：`threeViewPromptOf`（身份描述 + 正/侧/背三视图约束）、`needsThreeView`（有定妆照、还没三视图才生成）、`threeViewRefsOf`（按本镜出场角色收三视图地址）。
  - 参考回流：`orderedReferences` 新增 `threeViews` 槽（表演参考之后、镜头自带图之前，按 identity 职责锁身份），`run-images.ts` 逐镜生图时把出场角色的三视图注入参考图——大角度变化比单张正面定妆照锁得更稳。
  - 生成执行器 `execCharacterThreeViews`（`src/server/agent/run-character-refs.ts`）：复用图类工作流，从定妆照作参考生成三视图回写 `threeViewUrl`；单角色失败只记日志、不阻断；没配图类工作流整步跳过。
  - 自主 run 接入：`planNextRunAction` 在定妆照齐了、有图类工作流、还有角色没三视图时插入 `render_character_three_views` 一步（失败也置 `characterThreeViewsDone`，不卡死 run）；`toRunView` 新增 `threeViewPendingCount`。
  - 用例：`acting-reference.test.ts`（提示词形状 / 生成条件 / 角色锚点收集各一组）、`reference-roles.test.ts`（三视图入槽顺序 + 空地址跳过）、`run-types.test.ts`（三视图步骤插入 / 已尝试不再插 / 无图工作流不插 + 全空视图形状）。
  - **明确不做**：不自研三视图模型——始终经 ComfyUI 图类工作流；表情表 / 服装变体的生成入口另立单。
