## Fixed

- **AST 判据聚合档失败时打印的复验命令补上 `gates/` 路径段**（`scripts/gates/run-ast-gates.cjs`）：
  此前收尾段拼的是 `node scripts/${scriptOf(tag)}`，而 `GATES[].script` 只存文件名，照抄执行
  报 `MODULE_NOT_FOUND`。现改为从清单脚本的真实位置推导相对仓库根的路径（如
  `node scripts/gates/check-swallowed-errors.cjs`），未知 tag 的兜底同样落在 `scripts/gates/`。
- 判据（`tests/ast-gates-aggregate.test.ts`）：失败收尾段的每条复验命令必须指向 `scripts/gates/`
  下的已知判据脚本，且该脚本在探针仓库里真实存在。
