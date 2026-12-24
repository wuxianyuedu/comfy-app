## Changed

- **工坊服务端编排收敛成薄编排，与界面、自主 run 共用一条生成链路（#7081）**：
  - 新增纯函数 `src/lib/workshop/shot-media-plan.ts`：`planShotImage` / `planCharacterImage` 统一提示词（含视觉圣经与参考图职责注解）、负向词（含负向清单）、参考图顺序与 LoRA、种子与尺寸；界面流水线、自主 run 逐镜生图、MCP 编排器都只读这一份计划。
  - 新增服务层 `src/server/workshop-media/shot-media.server.ts`（状态查询与取消拆在同目录 `shot-media-status.server.ts`）：生图经 `workflow-run.server` 入队应用任务系统（任务表里真有行），生视频经应用成片管线（`createFilmFromProject` + `startFilm`），镜头记 `film:<id>`；状态查询 / 取消读同一张任务表与影片表，成功时把成片片段回写 `clipUrl`。
  - `orchestrator-media.ts` 的 `generateImage` / `submitVideo` / `pollVideo` 退成薄封装，动态加载上述服务层（保持纯 Node MCP 入口可加载）；`createAppMediaExecutor` 的应用内执行器直接转交同一服务层。
  - 退役 `src/server/workshop/` 下的直连实现：删除 `comfyui.ts` 的 `generateImageViaComfyUI` / `submitVideoViaComfyUI` / `runComfyWorkflow` 与自轮询、`api-channel.ts`、`tail-relay.ts`、`comfyui-txt2img.ts`；`comfyui.ts` 只保留配置、口型模板与素材上传辅助。
  - 新增共享计划、服务层（真实任务表入队 / 成片管线提交与状态回写）用例，并改写编排与并发用例不再 mock `comfyui.ts`；FR-WP-07 状态更新为「已上线（MCP 驱动，与 run 引擎同一条链路）」。
