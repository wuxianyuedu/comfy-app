## Added

- **测试模型的「执行日志 / 运行记录 / 生成进度」三块改为可折叠卡片**（ISSUE #6608）：整行标题是折叠开关
  （chevron + 图标 + 名称 + 右侧计数提示），点一下收起 / 摊开正文，折叠后只留一行标题。默认展开、不改现状；
  用户手动开合后按 `storageKey` 写 localStorage、下次进来照旧（与运行记录落盘同一套 `~/lib/browser-storage`
  地基，SSR / 隐私模式静默降级为仅当次会话）。折叠一律走全库唯一实现 `~/components/ui/disclosure`（base-ui
  `Collapsible`，`hiddenUntilFound` 让页内查找仍能命中折叠内容），不另写布尔 state。新增共用壳
  `CollapsiblePanel.tsx`：`LogsCard` / `TaskProgressPanel` / `ModelTestRunHistory` 三处改用它，各自的
  操作控件（自动滚动、大屏查看、范围切换、清空）随之收进面板内。
