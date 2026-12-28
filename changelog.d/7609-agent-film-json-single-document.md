## Fixed

- **工坊 CLI 的 `--json` 现在 stdout 恒为单一 JSON 文档**：`--list-projects --json` 此前输出与人读模式相同的文本，现在输出 `{ "ok": true, "projects": [{ "id", "name", "updatedAt" }] }`；所有失败路径（用法错误、HTTP 错误、连不上应用、文件读不到、评审动作失败）现在也在 stdout 输出 `{ "ok": false, "outcome": "failed" | "usage", "error": { "code", "message" }, "errors"? }` 并带稳定的 `error.code`（此前只有 stderr 上一行纯文本、stdout 为空）；发起 / 观察模式的进度行、运行日志、自动批准提示与 `--new` 的过渡语改走 stderr，`--new` 建出的项目 / 会话 id（`createdProjectId` / `sessionId`）进最终文档；评审动作统一输出 `{ "ok": true, "result" }`；`--json` 配 `--help` 输出 `{ "ok": true, "help" }`。成功信封带 `ok: true`，退码表不变。
