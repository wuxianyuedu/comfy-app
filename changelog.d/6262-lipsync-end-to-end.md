## Added

- **口型同步端到端接线**（ISSUE #6262，接 #6281 的通道判据）：把对白音轨真喂进逐镜视频生成，
  不再只停在时间轴数据。
  - 工坊 MCP `workshop_submit_video`：镜头有 `audioUrl` 时把音频交给口型通道
    （`submitVideoViaComfyUI` 的 `audioDataUrl`），新增逐镜 `useLipSync:false` 开关；
    `workshop_set_comfy_workflow` 补 `lipSyncWorkflow` 配置口。
  - 自主 run `render_videos`：配了口型工作流时，逐镜先把该镜 TTS 对白音轨生成为就绪
    状态（`prepareShotAudio`，失败 / 超时只记回落提示，不阻断视频），再落一条 API 格式的
    ComfyUI 口型任务（`src/server/film/lip-sync-task.ts`：音频上传 → `{{audio}}` 替换 →
    任务行）；任务派发按载荷形状区分 UI / API 图（`executor-dispatch`），
    监看 / 取消 / 单镜失败隔离沿用既有链。
  - 回落诚实：缺对白或未配 `lipSyncWorkflow` 时照旧走图生视频，并在
    `Shot.lipSyncNotice` / 影片日志 / 质检面板里给出可见提示；`Shot.videoVia`
    记录本镜实际通道（`lipSync` / `i2v`），成片合成后回写统一项目。
  - 评审闭环：`Shot.videoQC` 新增 `lipSyncScore` 与「口型与对白」质检项，
    只对带对白的镜头要求读数；缺评测分落「没量到」，不冒充通过。
  - 用例：口型判据四态 + 回落提示、PR 逐镜音频透传 / 关闭开关、run 逐镜路由与回落、
    口型任务建行、API 载荷派发、带对白镜头的质检项、面板回落提示。
