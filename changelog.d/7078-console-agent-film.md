## Added

- **控制台补「AI 自主成片」入口与动作型预设（#7078）**：不写代码的用户不用开终端就能在应用里发起自主成片。
  - 控制台顶部新增最小表单：选项目 / 一句话创意 / 是否自动评审 → 发起；调已有 tRPC `run.start`，成功后跳到项目主页「AI 自主成片」操纵台看进度与成片。run 在服务端推进，不受控制台单条命令 10 分钟上限与切走视图回收影响。
  - 预设目录区分**命令型**与**动作型**：新增「AI 成片」组（`ai-film-start` / `ai-film-open`，`kind: "action"`、无 `command` 字段），点击直接触发动作，不经过 `parseConsoleLine`；命令型预设行为不变。
  - `.mcp.json` 登记本应用工坊 MCP（`comfy-workshop`，stdio `pnpm mcp:stdio`），描述写明「做片走它，comfy-mcp 只用于探索 / 调试工作流」；`docs/guide-non-developer.md` 补「在应用里发起自主成片」一节，产品文档与控制台指南同步八组口径。
  - 单测覆盖：动作型预设不带 command、不进命令表、点击走 `onAction` 不走 `onFill`；`ConsoleView` 点动作型预设与表单提交均调 `run.start` 并跳到项目主页。
