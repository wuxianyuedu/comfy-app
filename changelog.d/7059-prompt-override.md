## Fixed

- 分镜提示词覆盖：AI「润色」与手改写入的 `shot.prompt` 带 `promptOverridden` 标记，后续重算（含服务端 `rebuildShotPrompts` 与 MCP `workshop_set_storyboard`）不再用模板冲掉；改描述 / 景别 / 出场角色后清除标记并恢复派生。
