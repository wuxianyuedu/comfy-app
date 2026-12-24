## Added

- **MCP `submit_video` 承接逐镜视频入参并做尾帧接力抽帧（ISSUE 7033）**：此前 MCP 侧提交视频只带 prompt/负向/首帧，时长、画幅、种子与「上一镜尾帧接本镜首帧」都到不了执行通道 —— 界面能调的参数在 MCP 链路上被静默吞。现在：
  - **入参面**：`SubmitVideoInput` 新增 `duration`（秒）、`size`（比例 + 像素档的 SizeSpec 表达）、`seed`、`fps`/`frames`、`continuityFromShotId`；`submit_video` 工具 schema 与描述同步。api 通道把 `size` 按**视频场景**尺寸表（与界面 / 成片同一张生效表）折成 `"WxH"` 经 `videoBody` 透传，`duration` 走上游通行名；comfyui 通道折成 `{{width}}/{{height}}` 与 `{{duration}}/{{frames}}/{{fps}}/{{seed}}` 数值占位注入。
  - **数值占位层外提为纯模块 `~/lib/workshop/workflow-placeholder`**：占位替换（原在 JSON 文本上做裸字符串手术的结构替换口径不变）+「数值档占位符」对账 —— 入参给了而模板没占位、或模板占位没给值，都在回包 `paramsNote` 里点名，不静默吞。i2v 与口型模板共用该层。
  - **尾帧接力**：`continuityFromShotId` 显式入参优先，其次分镜定稿存的来源；来源镜头有已完成片段 ⇒ 经新抽帧核（`~/lib/media/tail-frame.server`，与成片管线同源）抽尾帧当本镜首帧；无片段 / ffmpeg 缺失 / 解码失败 ⇒ 回落定稿首帧并在回包 `continuityNotice` 注明，不冒充接上。
  - **顺带收口的结构账**：`videoBody` 与其请求 / 结果类型下沉独立模块（core 越过文件长度基线 + 断 core⇄video-body 环）；`submitVideoImpl` 按「接力首帧解析 / comfyui 侧 / api 侧」拆分（改动面函数复杂度硬闸）；MCP 注册块迁 parts（workshop-mcp 同因）。文档 `docs/workshop-mcp.md` 的 submit_video 段同步。
