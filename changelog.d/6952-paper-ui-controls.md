## Added

- **代码成片工作台 · 纸面质感控件**：资产面板新增「纸面质感」组（无 / 网点 / 水彩边缘），点选经 `DraftPatch.paperMode` 写入 `render.lineStyle.paperMode` + 默认 `paperGrain`（dots 0.25、watercolor 0.3）；选「无」写 `paperGrain: 0` 覆盖预设默认并清掉 `paperMode`，保留 `presetRef` 与其它覆盖字段；工作台回显当前档位（`paperGrain > 0` 时取 `paperMode`）。
