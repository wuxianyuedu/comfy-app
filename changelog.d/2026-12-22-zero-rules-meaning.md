## Changed

- **禁用指令必须带理由**：新增本地 oxlint jsPlugin `scripts/lib/oxlint-local-plugin.mjs`（两份配置以 `local` 名字加载），`local/disable-directive-reason` 要求每条 `oxlint-disable*` 指令带 `-- <理由 ≥ 12 字>`；全仓缺失 / 过短理由的指令同批补齐。
- **`no-await-in-loop` 改为文件头声明**：`local/sequential-await` 取代内置 `no-await-in-loop`——循环里的 `await` 须有文件头 `/* sequential-await: <理由 ≥ 12 字> */` 声明（`for (const x of await f())` 的循环头求值一次不算）。全仓 204 份文件的 500 条逐行禁用迁为文件头声明（逐行禁用 0 条）。
- **「清零」连豁免一起数**：`check-oxlint-zero-rules.mjs` 对每条已清规则并列输出「报错数 / 豁免数」（行内禁用按规则计数 + 文件级关闭 `(规则, 文件)` 对数，读数实现拆到 `scripts/gates/lint-exemptions.mjs`）；报错 0 而豁免 > 0 的结论行写「未清：豁免 N 条」。头注释不再手写清单条数（现读 `ZERO_RULES.length`）。
- 两份 oxlint 配置的 `react/function-component-definition` 统一为 `arrow-function`；05 / 14 / 19 章同步判据与口径。
