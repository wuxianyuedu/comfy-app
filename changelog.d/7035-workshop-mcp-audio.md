## Added

- 工坊 MCP 音频面（ISSUE #7035）：新增 `workshop_list_voices`、`workshop_set_shot_audio`、`workshop_upload_audio`、`workshop_set_bgm`、`workshop_set_subtitles` 五个工具；角色卡支持 `voiceId` 音色绑定（缺省回落 `voice.timbre`）；逐镜 TTS 复用工作流库任务链并回写 `shot.audioUrl`；会话级 BGM / 字幕配置落 `data/workshop-audio/<sessionId>.json`。

## Changed

- `workshop_compose_final` 接受 `audio { dialogue, bgm, loudnorm }` 音频混音配置（BGM 缺省沿用会话设置），混音支持 BGM 音量 / 关闭闪避 / loudnorm；合成后黑帧 / 冻结 / 静音观感自检读数随回包 `audit` 返回（ISSUE #7035）。
