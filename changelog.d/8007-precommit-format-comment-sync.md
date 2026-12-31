## Changed

- `.githooks/pre-commit` 里 `check-reformat-only.cjs` 上方那段块注释按现状重写：删掉「prettier 格式硬闸**已挪到平台侧**（`.cnb.yml` 的「prettier 格式」）」这条与实际执行面相反的口径，改成指向 D0 那两步（`check-format.cjs --staged` 本地判 + 本地修、`check-reformat-only.cjs` 判重排），平台侧第二层写成 GA `.github/workflows/pr-gate.yml` 的两格「oxfmt 格式」（`--changed` + 全量档）；同段里 prettier 时代的三处措辞换回 oxfmt。
- `scripts/gates/check-reformat-only.cjs` 头注同型残留一并改：格式门禁已由棘轮翻成硬闸（无基线、无 `--update`），「存量 576 个文件未过 prettier」改为当时的立案读数。
- `tests/doc-guide-stale-claims.test.ts` 补过期口径钉子：钩子注释里「prettier 格式硬闸已挪到平台侧」/「`.cnb.yml` 的「prettier 格式」」/「过一遍 prettier 就变成另一种」三种旧说法不许回来，并正面钉 D0 那两步仍在执行面。
