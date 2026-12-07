## Added

- **口型同步动画生成的通道接线**（ISSUE #6262）：带对白的动漫镜头，角色嘴型对不上台词是观感上最刺眼的破绽。此前口型只到「时间轴数据」这一层（`audio-timeline.ts` 产出 `startSec/endSec` + 评审维度「口型与对白」），文件头明写「TTS / 口型生成走现有模型通道」——没有任何链路真把对白音轨喂进视频生成去驱动嘴部运动。现在补上通道选择 + 接线 + 回落（不自研口型模型，始终经 ComfyUI 工作流）：
  - `ComfySettings` 新增 `lipSyncWorkflow`（口型工作流，含 `{{audio}}` 占位）。
  - `substitutePlaceholders` 支持 `{{audio}}` 占位替换（与 `{{prompt}}/{{negative}}/{{image}}` 同机制，按值遍历；没给 audio 时替换成空串，不残留占位符）。
  - 纯判据 `shouldUseLipSyncChannel({ hasAudio, hasLipSyncWorkflow })`：镜头有对白音轨 **且** 配了口型工作流才走口型通道；缺任一项回落常规图生视频（口径同「缺模型落没量到」，不冒充已同步、不凭空生成）。
  - `submitVideoViaComfyUI` 接 `audioDataUrl`：命中口型通道时用 `lipSyncWorkflow` + 上传对白音轨填 `{{audio}}`，返回 `via: "lipSync"`；否则用 `videoWorkflow` 走 `via: "i2v"`。缺口型工作流但配了音轨时给明确报错（去哪配、含哪些占位）。
  - 用例：`comfyui.test.ts` 新增 `{{audio}}` 替换（命中 + 缺值填空串）+ `shouldUseLipSyncChannel` 四态（有音轨有工作流 / 各缺项回落）。
  - **明确不做**：不自研口型模型——始终经 ComfyUI 工作流；本单交付「通道选择判据 + 音频占位接线 + 回落 + 报错出口」这块地基。逐镜生视频（`render_videos`）与片段评审按 `via` 分流、把镜头 `audioUrl` 喂进 `submitVideoViaComfyUI` 的端到端接线，是消费本判据的下一步（需口型工作流在场才验得动）。
