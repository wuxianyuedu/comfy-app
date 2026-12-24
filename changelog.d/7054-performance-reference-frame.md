## Fixed

- **表演参考不再把视频塞进图生图参考槽**：生成表演参考时顺手抽中段代表帧写角色卡 `performanceFrameUrl`（旧角色只有视频缺帧时在角色定妆照阶段补抽）；逐镜生图与界面手动生图只用代表帧、按 `performance` 职责注入并标注「这是表演参考，只取神态与动作」，且 `orderedReferences` 统一拦下 mp4/webm/mov 等视频地址。
- 职责表新增 `performance` 禁带项（背景、机位与服装变化）；成片逐镜视频阶段改为拿表演参考整段视频走 `referenceVideos` 并带同一职责标注，口型模板通道不下发时给可见 warning。
