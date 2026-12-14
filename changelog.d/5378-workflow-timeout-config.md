## Added

- 按工作流独立配置执行超时（ISSUE #5378）：新增纯函数 `src/lib/workflow/workflow-timeout.ts`，
  优先级「仓库固件 > 行内 `paramMap.timeoutMs` > 全局 10min」。入队（tRPC 生成 / 工坊成片编排）
  解析一次写进 `task.params.timeoutMs`，执行链按任务取值：`--timeout` = 任务值/1000、
  comfy-cli 看门狗 = 任务值 + 15min、WS 看门狗按 taskId 读任务值、首帧包络 = 任务值 + 1min
  （`firstFrameWaitFor` 派生，缺省逐位不变）。非法值回退全局；`LOCAL_TASK_TIMEOUT_MS` 30min
  安全阀不动。MiniMax H3 文生图固件的 `timeoutMs` 设为 900000（15min），改仓库 JSON 即对
  已存在的在线行生效，不覆盖 #5377 的「只补缺不覆盖」承诺。产品 FR-WF-23，需求数 143 → 144。
  UI 编辑留在后续单。\n\n
