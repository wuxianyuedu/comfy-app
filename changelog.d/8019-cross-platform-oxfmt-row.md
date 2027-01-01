## Fixed

- `docs/standards/windows-and-cross-platform.md` 的跨平台动作对照表里「oxfmt 格式」那一行按现状重写：去掉「格式棘轮」与「执行者 2026-10 起在平台侧 / `.cnb.yml` 的「oxfmt 格式」」——格式判据早已翻成硬闸（无基线、无 `--update`），执行者是本地 D0（`.githooks/pre-commit` 里的 `check-format.cjs --staged`，本地判 + 本地修）与平台侧第二层 GA `.github/workflows/pr-gate.yml` 的两格「oxfmt 格式」（`--changed` 改动面 ＋ 全量档）；`.cnb.yml` 全文没有这一格（GA 承接之后 PR 档已薄化）。
- 同批清掉三处已失效的拆篇前小节号：`windows-and-cross-platform.md` 那一行引的 `§13.5.1.1`、`11-测试与可观测性.md` 的 `13.5.1.1 / 13.5.1 / 13.5.2`、`13-提交与-code-review.md` 钩子清单里 `13.5.1.1 / 13.5.1.0` 与「见下面 13.5.1 / 13.5.1.1」——拆篇后这些小节在现行规范里没有对应标题，改成指针形态（`13 §13.5` + 执行者脚本的文件头）。
- `tests/doc-guide-stale-claims.test.ts` 补过期口径钉子：`windows-and-cross-platform.md` 里「oxfmt 格式棘轮」/「执行者 2026-10 起在平台侧」/「`.cnb.yml` 的「oxfmt 格式」」三种旧说法不许回来，并正面钉「oxfmt 格式硬闸」与 `pr-gate.yml` 仍在场。
