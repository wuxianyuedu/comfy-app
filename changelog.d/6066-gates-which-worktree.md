## Fixed

- **`pnpm gates:which` 不再把「站在 master 上改文件」答成「改动面为空」**（ISSUE #6066）：
  - 改动面按「基线 + 工作区」合并算：`resolveChangedFiles({ includeWorkingTree: true })`
    ——本仓的常态是「先改、再开分支、再提交」，站在 master（`HEAD` = `origin/master`）
    时只看「基线相对 HEAD 动了什么」的清单恒为空，用户手里的「我到底在动什么」被
    抹掉。现在「暂存 / 未暂存 / 未跟踪」会进改动面，`via` 里也写清「基线 + 工作区 N 个」；
    仍然「基线同 sha + 工作区也空」才退 2。
  - 收窄面那一行分开两种结论（此前两种结论共用同一格，读者分不出）：
    - **登记表为空**（#3586 后 `INCREMENTAL_GATES` 今日长度 = 0，实际 `ifModify` 收窄
      迁到 GA 的 `pr-gate.yml` 那一侧）⇒ 明说「收窄面登记表今日为空（N 条重档都在
      这一格）：… CNB 这份表不参与判定」；不再把 41 条全部列进「没有收窄面、任何
      改动都可能让它们红」——那是登记表**有项**时才成立的结论。
    - **登记表有项、本次一条都没碰到** ⇒ 保留既有口径：「本次碰到收窄面、会跑 0 条」
      +「没有收窄面、任何改动都可能让它们红」两行照旧。
  - `classifyHeavySteps` 返回值加 `registrySize`（与 `INCREMENTAL_GATES.length` 同源、
    可注入）；`gatesFor()` 从 `gatesSection` 抽出并导出，deps 原样下传 ——「登记表空 vs
    有项」两分支各测一次，不再靠真仓此刻是否为空撑判据。
  - 用例：`tests/gates-which.test.ts` 加 `registrySize` 转述与注入、渲染层两分支
    （空表不出「任何改动都可能红」行 / 有项全没碰保留旧两行 / 有项且命中逐条列出）。
