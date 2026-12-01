## Added

- **`pnpm ship --status` 多了一格读数：「这枚 open PR 还有没有内容」**（ISSUE #5475 / #5485）：同一张诉求被两条分支各做一遍、其中一边先落地之后，另一边会退化成**零内容的 PR** —— 它在平台上与「真在等人合并」长得一模一样（`open` + `conflict` + `处理人:` 标签），于是下一个人会再解一次同一处冲突（#5457 现场）。新读数（`scripts/ship/ship-diffless.mjs`）把平台算出来的逐文件 `patch` 拿去 base 的当前内容里逐行找，给三态：`diffless`（每一处改动 base 上都已经有）/ `has-content`（还有内容）/ `unknown`（差异不全或读不到，**不是结论**）。它**一次也不关单** —— 关闭是取舍动作，这条只把结论与出口印在那一屏上。
- 顺带把两个「看起来像判据、其实不是」的观测对象写进规范 §13.6.5.1：三点 diff 在 squash 拓扑下永远非空（拿它当证据会得到**相反**的结论），而「提交信息里的 ISSUE 号已被主干处置」是人对单子的阅读，机器判不出来、且在同一号被两条线各做一半时恰好错。
- 形状坑记进同一节并用例钉住：`list-pull-files` 的 `filename` 是**去掉目录的裸文件名**，仓库内路径只出现在 `blob_url` 的 `/-/blob/<sha>/<path>` 段里 —— 拿裸名去 `git show` 每次都 `path does not exist`，整条读数会静默退化成 `unknown`。

## Fixed

- **`readPullVerdict` 补两个字段**（`baseSha` / `hasPatches`）：前者是目标分支头的 sha（取 base 侧内容要用它），后者是「平台这次有没有在 PR 详情里带文件差异片段」。缺键分别是空串与 `false` —— 差异不在手上时那格只能落 `unknown`，不冒充「零内容」。
