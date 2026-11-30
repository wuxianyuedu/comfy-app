## Added

- 「提交信息声称连带退役 ⇄ 那棵树上还有谁引用」这一格有了判据（ISSUE #5432）：
  `scripts/gates/claimed-file-retirement.mjs`。一笔提交删掉（或改名走了）某条路径、
  而这一批的提交信息里有「连带退役」的声称点名了它，就去这一批的终态树上找
  「谁还 import / 登记着它」，判到即红并逐条打出文件与行号。
  **不是新入口、也不是新执行者** —— 由 `check-commit-claims.mjs` 在同一批提交上顺带调起，
  上面那三个执行者（`base` 段 chained、`premerge-check` 的 `claims` 段、平台 PR 的
  `提交声明核对` 一格）原样覆盖它。

## Changed

- **刻意只判「提交信息里声称过的那件事」**，不做通用扫描器（AGENTS 硬规则 24 / §12.20）：
  没声称的删除一律不查（那一形由 `typecheck` / 死 mock 门禁 / `coverage-targets-exist` 各自兜，
  #5419 那次它们全都在场且全部报红）；新加的一侧不判（拆文件属于实现自由）。
  误报面收在三处：注释行不算引用、`changelog.d/` 与 `CHANGELOG*.md` 不算引用（碎片点名被删
  路径是**应该的**）、单段文件名的匹配收窄到「这一批真删过的那几条」。

## Tests

- `tests/check-commit-claims.test.ts` 新增 8 条：声称后退役仍有人 import → 红、确实没人引用 → 绿、
  **没声称的删除不查**、覆盖率登记那类字符串也算引用、`changelog.d/` 不算引用、改名走的旧路径同样判、
  `--json` 带这一格的自足读数、以及真仓库里的反例。

## Docs

- 规范 §11.23.5.2.2 记下这一格的口径、误报面与**取证层的三个坑**（`cat-file --batch` 的
  `<size>` 是字节数、`git grep -z` 那条路走不通、根级产物目录与源码目录同名）。
