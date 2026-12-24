## Fixed

- **issue-refs 暂存档在合并态把改动面对到 MERGE_HEAD**：`--staged` 此前恒比 `git diff --cached`（对 `HEAD`，即我方头），在**解冲突合并提交**上被判成两重错——① 被并入一侧（主干几十笔提交）的全部行都算「本次新增行」，其存量 tracker 号整片假红；② diff 涨到数 MB 超出执行者读取预算，判据整个读不到输入、fail-closed 退 2 ⇒ 「钩子指引的解冲突合并」这条路被本判据自己焊死（本仓钩子明确不许 `--no-verify` 绕行）。修法与 `check-function-complexity.cjs` 钩子、格式闸合并收窄同一口径：`MERGE_HEAD` 在场 ⇒ `git diff --cached MERGE_HEAD`，本次合并只判**解冲突改写 / 本侧新增**的行；无 `MERGE_HEAD` 逐字维持原面。判定形态（`#`+数字、锚点排除、历史面豁免）零改动；`stagedDiffArgs` 两条自测落 `tests/check-issue-refs.test.ts`（合并态取基准 sha、普通提交维持 `--cached`）。
