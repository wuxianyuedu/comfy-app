## Added

- **工坊 MCP 目录发现（ISSUE 7632）**：新增 `workshop_list_workflows(kind)`（`image` / `video` / `tts` / `lipsync`，返回工作流 `id`、名称、模型与参考口数等）与 `workshop_list_skills`（风格与技能 slug 目录，支持 `category` / `q` 过滤）；`workshop_list_voices` 新增 `voiceCatalog` 音色目录（从 TTS 工作流 IO 的音色枚举项汇总 `{ id, name, workflowIds }`）。
- 所有要求 id 的 MCP 入参 `.describe()` 写明候选来源工具（工作流 / 风格 / 技能 slug / 音色 / 集 / 资产），工具说明同步更新；`SERVER_INSTRUCTIONS` 与 `docs/workshop-mcp.md` 工具清单补齐两个新工具并移除不存在的 `search_models` 指引。

## Fixed

- `workshop_list_voices` 不再静默吞掉工作流目录读取失败，也不再在缺少媒体执行器时回落空数组；BGM 目录仅 `ENOENT` 视为空，其余读取失败如实报错。
