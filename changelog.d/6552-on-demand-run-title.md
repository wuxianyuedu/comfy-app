## Fixed

- `--gh-logs pr:<号>` 代发的按需搬运构建，评论里明说「GA run 标题就是 PR #<号> · <标题>」，而 `pnpm ship --gh-logs` 自己派发的那一跳**从来没把那两枚送进 `--env`**：`ship-ga-logs-on-demand.mjs` 里 `readOnDemandRunTitle()` 读得到、`onDemandTriggerArgs()` 也接受，但派发链从头到尾没调过它。于是 ISSUE #6497 在 `--gh-logs` 这条路上等于没修 —— GA run 列表上仍是几十条同形的 `PR #manual · <sha>`，谁也认不出在修什么。
- 同批补一条**结构判据**：`--env` 里出现的每一枚 `GA_LOG_*` 都必须有一个读它的地方。这条链的两半散在两个文件里（船侧只写、`ci-ga-logs-on-demand.mjs` 只读），此前没有任何东西核对「写出去的是不是有人认」。
