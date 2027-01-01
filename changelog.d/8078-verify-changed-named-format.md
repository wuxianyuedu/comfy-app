## Fixed

- **`pnpm verify:changed --changed <名单>` 的 format 档不再静默跳过**：此前显式名单档把这一档
  推成 `{ code: 0, detail: "…不跑 format… —— 跳过" }` 并以 0 计入合计、整体退 0，脏文件本地绿、
  到平台 `oxfmt` 才红（与三态纪律「没跑 ≠ 绿」相悖）。现在换发 `check-format.cjs --files <名单…>`，
  判决实现与 `--changed` 同一份（`isChangedFaceFile` ∩ `GLOBS` + `collectUnformattedFiles` 点名档），
  只换「面从哪来」。
- **`check-format.cjs` 新增点名面档 `--files <路径…>`**：面就是点名的这批仓库相对路径；点名清单
  为空退 2（不冒充「未触及扫描面」），面内一份都不在 `GLOBS` 时报「未触及扫描面」，删除项不进判面。
- **`--help` 与文件头用法对齐**：`--changed <路径…>` 那一行改成「各档一一照跑，format 档按这份
  点名面判（`check-format.cjs --files <名单…>`），不再跳过」。
- 判据：新增 `tests/check-format-named-face.test.ts`（点名面脏 ⇒ 阻断并点名 / 干净 ⇒ 绿 /
  面外不进判面 / 空清单退 2 / 删除项不进判面）；`tests/verify-changed.test.ts` 补 4 条
  （点名面脏 ⇒ format 档非 0 并点名、干净 ⇒ 退 0、静默跳过的字面量已删、`--help` 说清覆盖范围）。
