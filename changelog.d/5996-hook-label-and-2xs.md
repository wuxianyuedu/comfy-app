## Fixed

- 门禁：`.githooks/pre-commit` 的 D0 里 `@ts-nocheck` 台账那一步的标签去掉反引号
  （D0 整块是 `sh -c '…'` 送的，反引号会被 shell 当成命令替换先执行掉，标签实际变成
  「 台账（…）」），并把 `tests/doc-check-hook-wiring.test.ts` 的 D0 名单同步到同一个
  字面 —— 两边此前各写一份，谁改谁红（#5996）。
- 模型适配：`AdapterEditorPanels.tsx` 的产物路径按钮由字面 `text-[11px]` 改用具名档
  `text-2xs`（两者渲染值相同，`design-md-contract-sync` 判的就是这一条）（#5996）。
- 模型适配：`derived-compute-memo` 的 B 档判据跟着落点搬 —— 模型树的分组 / 搜索 / 排序
  #5772 起整块住进 `AdapterNav`（`ModelAdaptersView` 那边只剩 `availableModes`），
  判据不再盯一份已经不在那个文件里的派生值（#5996）。
