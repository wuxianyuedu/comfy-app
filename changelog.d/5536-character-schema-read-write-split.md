## Fixed

- **工坊角色 / 镜头的读侧形状不再静默清空提示词**（#5536）：`characterInputSchema` /
  `shotInputSchema` 是 MCP 写侧入参契约（提示词由服务端 `rebuild*Prompts` 重算，输入
  强制清空），但 `Character` / `Shot` 类型此前也从它们派生 —— 持久化草稿过一次
  `parse` 就把 `positivePrompt` / `negativePrompt`（镜头是 `prompt` / `negativePrompt`）
  重置为空串。拆分：
  - 新增读侧 `characterSchema` / `shotSchema` 与列表 `characterListSchema` /
    `shotListSchema`：保留提示词，缺省补空串；
  - `Character` / `Shot` 改由读侧 schema 派生；写侧 `*InputSchema` 的「强制清空」
    仍保留（不放开 AI 直写提示词）；
  - `film.orchestrator` 解析持久化角色改走读侧；`contractToShots` 的对接说明同步改；
  - 补「读侧保留 / 写侧仍清空 / 读侧缺省补空串」回归用例，
    `CharacterPortraitStudio.test` 的 fixture 改用读侧 schema。
