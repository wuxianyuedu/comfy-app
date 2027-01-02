## Added

- `scripts/docs/doc-lines.mjs` 的体量预算加**字节与行宽**两个维度（口径在 `scripts/docs/doc-volume.mjs`）：
  单篇 ≤ 200 KB（204800 字节）、单行 ≤ 300 字符；新增文档与未超限文档按阈值判红，
  存量超限按改动前实测值逐文件挂账、只降不升（挂账即 git 基线，没有可手改的 JSON 账本）。
  `--check` 同时判行数（800 提醒 / 1000 上限）；`pnpm doc:lines` 读数增加 bytes / 最长行字符数
  与体量汇总；`tests/doc-lines.test.ts` 补正反样本（阈值边界、存量增长/下降、夹具 `--check --staged`）。
- `node scripts/devtools/scripts-inventory.mjs --gates`：只读复算 `scripts/gates/` 的文件数 / 字节 /
  JS 行数（`--json` 机器读），登记在 19 章 §19.3「存量怎么量」表。

## Changed

- `docs/standards/launch-logs-and-troubleshooting.md`（404 KB / 784 行、208 行超 300 字符）按题拆为
  日志布局 1 篇（`launch-log-layout.md`）+ 排障手册 3 篇（`launch-troubleshooting-startup.md` /
  `launch-troubleshooting-runtime.md` / `launch-troubleshooting-ui-and-gates.md`），主篇只留导航；
  宽表格转为「症状 → 根因 → 对策」三段式条目并折行到 ≤300 字符，正文逐条保留；
  登记 `docs/README.md`、`docs/standards/README.md`、`SCOPED_DOCS` 与全部锚点引用。
- `scripts/gates/quality-gate.ps1` 收敛为薄入口：只把 `-Mode` 翻成 `--mode` 调
  `scripts/gates/quality-gate.mjs` 并透传退出码（28 KB → 2.3 KB）；门禁表 / 依赖预检 / 运行器
  只在 mjs 一份。`tests/ps1-consistency.test.ts` 改为对账「mjs `GATES` ⇄ ValidateSet」，
  `tests/quality-gate-ps-precheck.test.ts` 改为守薄转发与 `.ps1` 语法 sweep；
  `gate-chain-scripts.cjs` 从 mjs `args` 字面量收脚本名（原先只有 ps1 `$Blocks` 才收得到的
  `premerge-check.mjs` / `rust-coverage.mjs` 不再漏），`check-gate-flag-claims.cjs` 同步去掉 ps1。
- `docs/standards/19-代码质量最严规范.md` §19.3 登记文档体量（行数 / 字节 / 行宽）的执行者与状态。

## Notes

- 规范正文存量里 31 篇仍有超 300 字符的表格长行，全部按基线挂账只降不升；本次只动超限的
  附录型长文 `launch-logs-and-troubleshooting.md`，其余存量章不在本单范围。
- `scripts/gates/` 现量 231 文件 / 3,277,353 字节 / JS 197 文件 65,186 行
  （`node scripts/devtools/scripts-inventory.mjs --gates`）。
