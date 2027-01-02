## Added

- **AI 任务协议第三、四阶段落地**：
  - 新增 `pnpm ai:submit`：提交前核对合同允许路径、实际改动风险、最新本地验证证据；按 R0~R3 审批矩阵决定是否自动合并（R0/R1 绿后自动合并，R2 需人工批准与回滚说明，R3 另需逐动作确认且禁止自动合并）；从合同与证据生成 PR 正文与提交信息后调用既有 `ship`。
  - 新增 `pnpm ai:finish`：追加结束事件、归档合同/事件/摘要/PR 正文到 `.workbuddy/archive/<taskId>/`、清理隔离 worktree，并支持 `--close-issue` 走既有 `ship --close-issue` 关单。
  - 新增机器可读规则注册表 `pnpm ai:rules`（36 条硬规则的 `id` / 触发 glob / 执行者 / 文档锚点 / 用例），`ai:brief` 按改动面注入命中子集，`--check` 校验规则 ↔ 执行者 ↔ 文档锚点 ↔ 用例一致性。
  - `AGENTS.md` 收缩为 71 行路由层（任务闭环、最高红线、命令索引、规范阅读表），硬规则正文迁入注册表与规范文档。
  - 新增 `pnpm ai:friction`：按时间窗聚合任务账本生成流程摩擦周报，输出失败门禁 Top、重复失败原因、重试 / CI 往返 / 人工介入候选；`--file-issues` 可显式逐条立案。
  - 任务合同与事件账本在主检出与链接 worktree 之间共享：在 `.worktrees/<taskId>` 里执行 `ai:brief` / `ai:verify` / `ai:submit` 自动落主检出 `.workbuddy/`。
  - 新增 `tests/ai-rules.test.ts` 与 `tests/ai-task-phase3.test.ts` 覆盖风险矩阵、提交校验、PR 正文、收尾归档、周报与规则一致性；`ai:verify` 从 `verify:changed --json` 的逐档人类可读输出之后截取末尾 JSON 信封，不再因前置日志误判 `details` 为空。
  - 对齐 bundle 体积预算基线：CI 生产构建实测 gzip 总量 `2916.8 KB → 2916.9 KB`（+98 B，文件数不变 275），而本分支与主干之间没有任何 `src/` 改动，系基线在 CI 环境之外生成导致的环境漂移；按 CI 读数把基线 `metric.gzip` 校准为 `2986908`，使 PR 档体积硬档恢复可判定。

## Fixed

- 修正关键 E2E 用例「满页 2000 行只渲染视口内的几十行」的切页耗时计时方式：改在页面内直接点「更早的一页」并用 `requestAnimationFrame` 等页码文案更新，不再把 Playwright 的 click 可操作性等待与 `expect` 轮询算进 1500ms 上限（CI runner 上实测 1.6s~2.6s 与本分支改动无关却恒红）。
