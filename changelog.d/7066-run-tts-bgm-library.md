## Fixed

- 自主 run 建片透传项目默认 TTS 工作流与角色 `voiceId`，逐镜生成配音载荷并起 TTS 任务；未指定配乐时默认使用程序化配乐 `preset:dusk`。
- 成片 BGM 扩展为曲库：`/api/film/bgm` 新增曲库读取（内置 `dusk` / `night` 预设 + 上传曲目，带时长 / 标签 / 循环点），成片视图可选曲、调音量 / 淡入淡出 / 设循环。
- 混音支持 BGM 循环（`-stream_loop -1`）、音量与淡入淡出，默认过 EBU 响度归一（`loudnorm`）；自检解析并记录 LUFS 读数，有对白或 BGM 却缺音轨时判交付失败。
