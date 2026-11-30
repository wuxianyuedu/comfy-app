## Changed

- 首页撤掉五块「没什么用」的区块（ISSUE #5418）：快捷入口四联卡（新建画布 / 全链路工坊 /
  模型库 / 工作流库）与「本机算力」「模型概览」两张状态卡。这四张入口在侧栏一直有常驻位置，
  两张状态卡的数据也在底部状态栏与模型库各有一份 —— 摆在首页只是重复，还把「接着做哪个项目」
  挤到折叠线以下。首页现在只剩「最近项目」一块（继续大卡 + 小卡栅格 + 新建入口）。

## Removed

- `src/components/studio/LocalComputeCard.tsx`、`HomeModelOverview.tsx`、`hooks/use-model-overview.ts`、
  `model-overview-derive.ts` 及各自的用例与 stories 整份删除；`e2e/home-local-compute.spec.ts`、
  `e2e/home-overview.spec.ts` 随之退役；覆盖率收集项与门槛同批撤掉（不留指向不存在文件的登记）。
  `HomePage` 的 `onNavigate` 与 `WorkspaceViewStack` 的 `onHomeNavigate` 两个 props 失去唯一消费点，一并删除。

## Tests

- `HomePage.projects.test.tsx` 新增一条防回归断言：那五块的字样一个都不许再出现，
  同时「最近项目」区必须在场（撤的是入口与状态，不是首页本身）。
