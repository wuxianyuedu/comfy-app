## Added

- 对白 Ducking 音频闪避（ISSUE #5307，借鉴 liblibTv 工艺手册 6.3）：成片混音时对白与 BGM 同时在场时，对白作 sidechain 触发 `sidechaincompress`（0.3s 衰减 / 0.5s 回升 / 12:1 压缩比），BGM 自动闪避；无对白轨时保持原 amix 形状，老数据/静音镜不破。补 2 条 ffmpeg 参数形状用例，产品阶段⑥口径同步更新。
