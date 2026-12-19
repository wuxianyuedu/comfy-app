## Changed

- **拆文件第二十六刀：`server/agent/run-engine.ts` 816 → 四份**。
  - `run-engine-execs-shared.ts`（41 行）：**执行器共享形状** —— `ExecResult`、喂提示词的项目
    元信息、`row.shots` 的运行期判据，以及执行日志时间戳的唯一出口。
  - `run-engine-execs-script.ts`（244 行）：**剧本侧执行器** —— 生成剧本 / 角色 / 分镜 /
    剧本评审 / 剧本返修。
  - `run-engine-execs-shot.ts`（202 行）：**镜头与成片侧执行器** —— 镜头评审 / 成片启动。
  - `run-engine.ts`（373 行）：入口 —— 动作名 / 阶段闸门 / 落库、`advanceRunLoop` 与
    单拍推进（计划 → 执行 → 审批 / 暂停）。

  依赖方向单一：入口与两个执行器族都只认共享形状，执行器族之间互不引用。
  `advanceRunLoop` / `gateStageFor` / `resetRunLoopGuardsForTest` 的出口面零改动。

## Fixed

- **两条挂账归零**：`max-lines` 1 份；`max-depth` 1 处（镜头评审里「文本 `try` 里再套视觉
  `try`」摞到第 5 层 —— 抽成 `aiShotVerdict` 一层调用，两层 catch 的判据与注释原样搬进去，
  `no-await-in-loop` 的豁免也跟着搬到调用点）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
