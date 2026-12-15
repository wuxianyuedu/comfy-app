## Added

- **代码成片 · 转场计划（L3 剪辑节奏·纯逻辑）**：`planComposeTransitions` 把 `timeline.cuts` 换算成 xfade 参数（offset = 累计时长 − 已用转场时长；hard=0）；用例覆盖全硬切与叠化扣减。执行器接 ffmpeg xfade/fade 为下一刀。
