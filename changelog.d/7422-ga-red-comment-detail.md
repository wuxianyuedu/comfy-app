## Changed

- **GA 判红评论补全「红在哪」、判绿隐藏红信息（#7422）**：失败点摘要新增识别 `R\d+ <规则说明>` 判据证据行（如 `R5 超限文件(src/… → 912 行,阈值 900)`），评论据此点名具体违规文件与条款；判红时另起一行点名真正 `conclusion=failure` 的 job（`failedJobs` 来自 `collectFailedJobLogs.failedNames`）；判绿则整块省略「红在哪 / 红在哪些 job」，只留结论行与取回出口（摘要仍与 `pnpm ship --gh-logs --brief` 同源）。补对应摘要、评论与端到端用例。
