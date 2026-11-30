## Fixed

- **`parsePatchTouchedLines()` 的返回类型窄到 `"add" | "del"`，消费点那处断言随之删掉**
  （ISSUE #5494）。PR #5488 带进来的 `readPullFileDiffs()` 在 `lines` 上写了一句
  `/** @type {{… side:"add"|"del" …}[]} */ (touched)` —— 源类型是宽 `string`，断言比原类型更窄，
  正是 `typescript(no-unsafe-type-assertion)` 判的形态。主干上 `pnpm run lint:oxlint` 因此退 1
  （全仓唯一一处命中）。
  修法是把窄化搬到**产生值的那一侧**：`parsePatchTouchedLines()` 的 `@returns` 声明成
  `side:"add"|"del"`（它本来就只 push 这两个字面量），消费点直接 `lines: touched`。
  这不是放宽判据 ——`no-unsafe-type-assertion` 照旧全仓生效，只是这一处不再需要断言。
  读数：`pnpm run lint:oxlint` 退 0（0 warnings / 0 errors）；`tsc --noEmit` 与
  `tsc -p tsconfig.scripts.json --noEmit` 均无输出；`tests/ship-diffless.test.ts` 19 条全绿。
