## Changed

- **MCP 媒体长任务统一成「提交即回句柄 + 有界等待」（ISSUE 7032）**：生图 / 生视频 / 合成此前在一次工具调用内同步等出结果（comfyui 通道最长 10 分钟），MCP 客户端默认 60s 就超时——客户端先放弃、服务端还在跑，AI 既拿不到结果也不知道任务仍在进行。修法：
  - `workshop_generate_image` / `workshop_compose_final`（注入媒体执行器时）拆成两段：提交即回 `{ status: "submitted", taskId }`（2 秒量级），不再同步等出图 / 等 ffmpeg；回包带「用 workshop_poll_task 等结果」的说明。
  - 新增 `workshop_poll_task({ taskId, waitSeconds ≤ 60 })`：有界等待，完成回结果；到点未完成回 `{ pending, note }` 与当前进度——**超时不是失败**（comfy-mcp 的回包语义），客户端可反复调用继续等。
  - 应用执行器（`createAppMediaExecutor`）新增 `submitShotImage` / `submitCompose`：生图走 `createWorkflowRunTask` 直建应用任务行（不再借道首帧合成链同步等待），回写镜头 / 角色产物由后台等待补齐（带 liveActivity，界面可见「MCP 生图任务进行中」）；成片合成挂后台（进程内账本 `compose:<sessionId>`），`getTaskStatus` 统一读进度（progress 透传，0 视作未报）。
  - stdio 链路（HTTP 执行器）：新增 tRPC `workshop.submitShotImage` / `submitCompose` / `getTaskStatus` 三个过程——状态查询收口到应用执行器，成片合成账本条目（不在 task 表）stdio 侧也查得到。
  - 语义不变：阻塞版 `renderShotImage` / `compose`（UI tRPC 用）与无执行器时的直投编排路径一字未动；生视频本就是提交即回；「超时不是失败」只作用于 poll 工具，任务自身失败仍如实报 failed。
