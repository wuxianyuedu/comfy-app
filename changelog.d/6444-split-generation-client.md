## Changed

- **拆文件第十六刀：`workshop/generation-client.ts` 638 → 三份 + 入口**。
  - `generation-client-task.ts`（109 行）：提交 / 取消 / 任务快照三条 tRPC 薄壳。
  - `generation-client-workflow-input.ts`（232 行）：封装工作流的执行载荷组装
    （工作流详情 → `workflowInputs` / `unmatched`、契约口清单、参考图挂载计划）。
  - `generation-client-stream.ts`（322 行）：任务 SSE 观察（`watchTask` 逐帧收窄 +
    `observeTaskUntilSettled` 的看门狗）。
  - `generation-client.ts`（53 行）：入口，出口面与拆之前一字不差。

  三份各自只跟一条关注点变化；入口只留转出。`generation-client-workflows.ts` 那份
  （#6602 拆的）不动。

## Fixed

- **四条挂账归零**：`max-lines`、`max-depth`（`progress` 帧的节点级读数抽出
  `progressNodeOf`）、`typescript/no-unnecessary-condition` 14 处（详情的 tRPC 查询
  按类型恒非空，`detail?.x ?? null` 的 `?.` 与 `??` 一并去掉；`taskType` 的空串回落
  改成显式 `=== ""` 判，`??` 判不出字符串的空串）。
- **登记跟着代码走**：客户端日志口（`console.info`）随 `watchTask` 搬进
  `generation-client-stream.ts`，`no-console` 台账那一行与
  `tests/single-logger-channel.test.ts` 的 `CLIENT_ONLY` 清单同改路径，处数不变。
