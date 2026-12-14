## Changed

- **拆文件第一刀：`src/lib/comfyui/reaper.ts` 837 行 → 三份**（R5 是 B 批的硬边界，
  在 >500 行的文件里改名或抽函数都要同笔净瘦 30 行，所以只能连拆一起做）。
  - `reaper-core.ts`（296 行）：依赖注入接缝（`configureReaper` / `resolveTaskRepo`）、
    tick 常量、`reaperState`（globalThis 单例）、`claimTerminal` / `queueEntries` /
    `isTaskClaimedInProcess` / `comfyHasActiveWorkflow` —— 三份共用。
  - `reaper-running.ts`（368 行）：RUNNING 侧对账 sweeper。原来内联 72 行的
    「查 /history → 判死 / 判成功 / 未知」抽成 `historyVerdict` + `verdictFromHistory` +
    `verdictWhenMissing` + `promptStillQueued`；主循环只剩 `handleNoPromptIdRow` /
    `handleRunningRow` 两句分派。
  - `reaper.ts`（363 行）：两条 QUEUED sweeper + 生命周期。公开面原样 re-export，
    `instrumentation.ts` 与 executor host 的注入链**零改动**。
- 收益（判据与文案逐字未改，只挪位置）：`max-depth` 在 `reaper.ts` 的 **13 处全清**、
  `max-lines` 那条（837 行）消失、`no-shadow` 的 1 处消失；`no-underscore-dangle` 的
  2 处（`__comfyReaper_v2`）随 globalThis 键搬到 `reaper-core.ts`，挂账名单改路径。
- 顺带把两处「for 循环里 try→await→判 outcome」的写库块抽成
  `finalizeDeadLetter` / `finalizeDeadHost`（深度 5 → 2），失败归还认领的语义不变。
