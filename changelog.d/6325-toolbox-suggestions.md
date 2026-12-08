## Added

- 工具台把输出里的「下一步命令」变成可执行入口（#6325）：运行结束后解析 `→ pnpm …  # 说明` 行，多条以下拉选项 + 「执行」，单条直接显示命令 + 「执行」；执行前二次确认，输出追加在当前工具下面（原诊断不丢）。安全边界不变 —— 客户端只回传 `{toolId, index}`，服务端只允许 `package.json` 真实脚本 / `pnpm install` / `scripts/**.mjs`（`tools/toolbox/suggestions.ts`），未知脚本与注入形状一律过滤。样例：`doctor:env` 的 `pnpm db:migrate` / `pnpm agent:index --init`。
