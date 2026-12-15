## Added

- 在线工作流数据跟仓库走（ISSUE #5377）：新增 `src/lib/workflow/builtin-workflows/` 固件目录，
  MiniMax H3 文生图整行（RAW、对外参数连线、模式清单、每模式默认值、布局）以 JSON 入库随代码分发，
  不再只停在本机被 gitignore 的 `db.sqlite`。`registry.ts` 提供只读解析与一致性校验（含 #5148
  thinking=false 断言），`ensure.server.ts` 严守校验，`WorkflowTemplateRepository.ensureBuiltIns`
  按稳定 id 补缺（`onConflictDoNothing`、只插缺不覆盖用户改名与改动），`workflow.list` 首次读触发。
  固件预留 `timeoutMs` 字段（分档超时见 ISSUE #5378）。产品 FR-WF-22 / 需求数 142 → 143，
  数据落点登记 `workflow-library-repo`；补纯函数、幂等与写回用例。\n\n
